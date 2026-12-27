// The parts of setup.sh that handle secrets. They read from the environment, files or stdin, never from arguments, and
// print no secret.
//   sql         make out/watch-login.sql (and keep the new password in out/db-password until Cloudflare has it)
//   hyperdrive  create or update the Hyperdrive config; prints its id
//   secrets     prints the Worker secrets that are set in the environment, as JSON (for "wrangler secret bulk")
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const NAME = "printio-watch";
const PASSWORD_FILE = "out/db-password";

/** What Postgres stores for a password, computed here so the password itself never appears in any SQL. */
export function scramVerifier(password, salt = randomBytes(16), iterations = 4096) {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const hmac = (text) => createHmac("sha256", salted).update(text).digest();
  const stored = createHash("sha256").update(hmac("Client Key")).digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${hmac("Server Key").toString("base64")}`;
}

/** The session pooler address of the project (user "postgres" or "postgres.<ref>") -> Hyperdrive's origin, no password. */
export function watchOrigin(poolerUrl) {
  const bad = "SUPABASE_POOLER_URL must look like postgresql://postgres.<ref>@<host>:5432/postgres";
  if (!URL.canParse(poolerUrl)) throw new Error(bad); // the address itself is never echoed: it may hold a password
  const url = new URL(poolerUrl);
  const match = /^postgres(\.[a-z0-9]+)?$/.exec(url.username);
  if (!/^postgres(ql)?:$/.test(url.protocol) || !match || !url.hostname) throw new Error(bad);
  if (url.port === "6543") throw new Error("use the SESSION pooler (port 5432)");
  return {
    scheme: "postgres",
    host: url.hostname,
    port: Number(url.port || 5432),
    database: url.pathname.slice(1) || "postgres",
    user: `printio_watch${match[1] ?? ""}`,
  };
}

function sql() {
  mkdirSync("out", { recursive: true });
  // Kept until Cloudflare has it, so running this twice does not change the password under the SQL already run.
  if (!existsSync(PASSWORD_FILE)) writeFileSync(PASSWORD_FILE, randomBytes(24).toString("hex"), { mode: 0o600 });
  const password = readFileSync(PASSWORD_FILE, "utf8").trim();
  const template = readFileSync("sql/watch-login.sql", "utf8");
  writeFileSync("out/watch-login.sql", template.replace("password '__PASSWORD__'", () => `password '${scramVerifier(password)}'`));
}

async function api(method, path, body) {
  const env = process.env;
  const base = env.CF_API_BASE || "https://api.cloudflare.com/client/v4";
  const res = await fetch(`${base}/accounts/${env.CLOUDFLARE_ACCOUNT_ID}${path}`, {
    method,
    headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    // Only Cloudflare's numbers: their messages could repeat what was sent.
    throw new Error(`Cloudflare refused ${method} ${path} (HTTP ${res.status}, code ${(json.errors ?? []).map((e) => e.code).join(",") || "none"})`);
  }
  return json.result;
}

async function caId(file) {
  const certificates = readFileSync(file, "utf8");
  if (!certificates.includes("BEGIN CERTIFICATE") || certificates.includes("PRIVATE KEY")) throw new Error("DB_CA_CERT_FILE must be a certificate (.crt / .pem)");
  const name = `${NAME}-db-ca-${createHash("sha256").update(certificates).digest("hex").slice(0, 8)}`;
  const found = (await api("GET", "/mtls_certificates")).find((c) => c.name === name);
  const id = found?.id ?? (await api("POST", "/mtls_certificates", { ca: true, certificates, name })).id;
  // A CA must be switched on for Hyperdrive before a config may use it (wrangler has no command for this).
  await api("POST", "/hyperdrive/mtls/bind", { mtls_certificate_id: id, enabled: true });
  return id;
}

async function hyperdrive() {
  const env = process.env;
  const existing = (await api("GET", "/hyperdrive/configs")).find((c) => c.name === NAME);
  const password = existsSync(PASSWORD_FILE) ? readFileSync(PASSWORD_FILE, "utf8").trim() : null;
  if (!existing) {
    if (!password) throw new Error("first run ./setup.sh --sql-only and run its SQL in Supabase");
    if (!env.SUPABASE_POOLER_URL) throw new Error("set SUPABASE_POOLER_URL");
    if (!env.DB_CA_CERT_FILE) throw new Error("set DB_CA_CERT_FILE (without it the database's certificate cannot be checked)");
  }
  if (existing && password && !env.SUPABASE_POOLER_URL) throw new Error("set SUPABASE_POOLER_URL (needed to store the new password)");
  if (env.SUPABASE_POOLER_URL && !password) console.error("note: SUPABASE_POOLER_URL is only stored together with a new password");

  const body = { name: NAME, caching: { disabled: true } }; // a cached watch.snapshot() would hide every problem
  if (password) body.origin = { ...watchOrigin(env.SUPABASE_POOLER_URL), password };
  if (env.DB_CA_CERT_FILE) body.mtls = { ca_certificate_id: await caId(env.DB_CA_CERT_FILE), sslmode: "verify-full" };
  else if (existing.mtls?.sslmode !== "verify-full") throw new Error("set DB_CA_CERT_FILE (the database's certificate is not being checked)");

  const config = existing
    ? await api("PATCH", `/hyperdrive/configs/${existing.id}`, body)
    : await api("POST", "/hyperdrive/configs", { ...body, origin_connection_limit: 5 });
  process.stdout.write(config.id);
}

function secrets() {
  const out = {};
  for (const name of ["ALERT_EMAIL", "TYPESAFE_API_KEY"]) if (process.env[name]) out[name] = process.env[name];
  process.stdout.write(JSON.stringify(out));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const run = { sql, hyperdrive, secrets }[process.argv[2]];
    await run();
  } catch (error) {
    console.error(`STOP: ${error.message}`);
    process.exit(1);
  }
}
