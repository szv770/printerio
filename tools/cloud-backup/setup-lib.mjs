// The parts of setup.sh that handle secrets. They read from the environment or stdin and never from arguments.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { writeFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** What Postgres stores for a password, computed here so the password itself never appears in any SQL. */
export function scramVerifier(password, salt = randomBytes(16), iterations = 4096) {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const hmac = (text) => createHmac("sha256", salted).update(text).digest();
  const stored = createHash("sha256").update(hmac("Client Key")).digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${hmac("Server Key").toString("base64")}`;
}

/** The session pooler address of the project (user "postgres" or "postgres.<ref>") -> the backup login's address. */
export function backupUrl(poolerUrl, password) {
  const url = new URL(poolerUrl);
  const match = /^postgres(\.[a-z0-9]+)?$/.exec(url.username);
  if (!/^postgres(ql)?:$/.test(url.protocol) || !match || !url.hostname) {
    throw new Error("SUPABASE_POOLER_URL must look like postgresql://postgres.<ref>@<host>:5432/postgres");
  }
  if (url.port === "6543") throw new Error("use the SESSION pooler (port 5432); pg_dump does not work on port 6543");
  url.username = `printio_backup${match[1] ?? ""}`;
  url.password = password;
  return url.toString();
}

/** argv: sqlTemplate sqlOut ("" "" = keep the current database password). Prints the secrets as JSON on stdout. */
function main([template, out]) {
  const env = process.env;
  const secrets = {};
  for (const name of ["AGE_RECIPIENT", "ALERT_EMAIL", "HEARTBEAT_URL"]) if (env[name]) secrets[name] = env[name];
  if (secrets.AGE_RECIPIENT && !/^age1[0-9a-z]+$/.test(secrets.AGE_RECIPIENT)) {
    throw new Error("AGE_RECIPIENT must be the PUBLIC key (starts with age1). Never give the secret key to anyone.");
  }
  if (env.DB_CA_CERT_FILE) secrets.DB_CA_CERT = readFileSync(env.DB_CA_CERT_FILE, "utf8");
  if (out) {
    if (!env.SUPABASE_POOLER_URL) throw new Error("set SUPABASE_POOLER_URL (needed to set the database address)");
    const password = randomBytes(24).toString("hex");
    secrets.DATABASE_URL = backupUrl(env.SUPABASE_POOLER_URL, password);
    // Written before the secret is stored: the SQL can never be lost while Cloudflare already holds the new password.
    writeFileSync(out, readFileSync(template, "utf8").replace("password '__PASSWORD__'", () => `password '${scramVerifier(password)}'`));
  }
  process.stdout.write(JSON.stringify(secrets));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`STOP: ${error.message}`);
    process.exit(1);
  }
}
