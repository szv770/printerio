import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { scramVerifier, watchOrigin } from "../setup-lib.mjs";

const tool = fileURLToPath(new URL("..", import.meta.url));
const fake = mkdtempSync(join(tmpdir(), "fake-watch-"));
// setup.sh runs in a copy, so a real password waiting in out/ is never touched.
const root = join(fake, "tool");
for (const name of ["setup.sh", "setup-lib.mjs", "sql", "wrangler.jsonc", "test/fake-wrangler.mjs"]) cpSync(join(tool, name), join(root, name), { recursive: true });
const cert = join(fake, "ca.crt");
writeFileSync(cert, "-----BEGIN CERTIFICATE-----\nnot a real one\n-----END CERTIFICATE-----\n");

// Stands in for the parts of Cloudflare's API that setup-lib.mjs calls.
const state = { certs: [] as any[], configs: [] as any[], requests: [] as { method: string; url: string; body: any }[] };
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : null;
    const url = req.url!.replace(/^\/accounts\/0+/, "");
    state.requests.push({ method: req.method!, url, body });
    let result: unknown = {};
    if (url === "/mtls_certificates") result = req.method === "GET" ? state.certs : state.certs[state.certs.push({ id: "ca-1", name: body.name }) - 1];
    else if (url === "/hyperdrive/configs" && req.method === "GET") result = state.configs;
    else if (url === "/hyperdrive/configs") result = state.configs[state.configs.push({ ...body, id: "a".repeat(32) }) - 1];
    else if (url.startsWith("/hyperdrive/configs/")) result = Object.assign(state.configs[0], body);
    res.end(JSON.stringify({ success: true, result }));
  });
});
before(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r)));
after(() => {
  server.close();
  rmSync(fake, { recursive: true, force: true });
});

const TOKEN = "token-THAT-MUST-NOT-BE-PRINTED";
const first = {
  ALERT_EMAIL: "owner@example.test",
  TYPESAFE_API_KEY: "jev-key-THAT-MUST-NOT-BE-PRINTED",
  SUPABASE_POOLER_URL: "postgresql://postgres.abcd1234@pooler.example.test:5432/postgres",
  DB_CA_CERT_FILE: cert,
};
let output = "";
function setup(extra: Record<string, string> = {}, ...args: string[]) {
  const env = {
    PATH: process.env.PATH!,
    FAKE_DIR: fake,
    WRANGLER: join(root, "test/fake-wrangler.mjs"),
    CF_API_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    CLOUDFLARE_API_TOKEN: TOKEN,
    CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
    ...extra,
  };
  const child = spawn("bash", [join(root, "setup.sh"), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  child.stdout.on("data", (d) => (text += d));
  child.stderr.on("data", (d) => (text += d));
  return new Promise<{ code: number | null; output: string }>((r) => child.on("close", (code) => ((output += text), r({ code, output: text }))));
}
const sql = () => readFileSync(join(root, "out/watch-login.sql"), "utf8");
const saved = () => readFileSync(join(root, "out/db-password"), "utf8");
const passwords: string[] = [];
const noSecretAnywhere = () => {
  const everywhere = output + (existsSync(join(fake, "calls.log")) ? readFileSync(join(fake, "calls.log"), "utf8") : "") + sql();
  for (const secret of [TOKEN, first.TYPESAFE_API_KEY, ...passwords]) assert.ok(!everywhere.includes(secret), "a secret was printed or passed as an argument");
};

test("without the SQL step a first run stops and changes nothing", async () => {
  const run = await setup(first);
  assert.notEqual(run.code, 0);
  assert.match(run.output, /--sql-only/);
  assert.equal(state.configs.length, 0);
});

test("--sql-only: SQL with a fingerprint, not the password; twice keeps the password", async () => {
  assert.equal((await setup({ CLOUDFLARE_API_TOKEN: "" }, "--sql-only")).code, 0);
  passwords.push(saved());
  assert.match(saved(), /^[0-9a-f]{48}$/);
  assert.match(sql(), /password 'SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+' connection limit 10/);
  assert.match(sql(), /statement_timeout = '10s'/);
  await setup({}, "--sql-only");
  assert.equal(saved(), passwords[0]);
  noSecretAnywhere();
});

test("first run: certificate, verify-full, no caching, deploy, secrets; the password copy is removed", async () => {
  const run = await setup(first);
  assert.equal(run.code, 0, run.output);
  const config = state.configs[0];
  assert.deepEqual(config.caching, { disabled: true });
  assert.deepEqual(config.mtls, { ca_certificate_id: "ca-1", sslmode: "verify-full" });
  assert.deepEqual([config.origin.user, config.origin.password], ["printio_watch.abcd1234", passwords[0]]);
  assert.ok(state.requests.some((r) => r.url === "/hyperdrive/mtls/bind" && r.body.enabled));
  assert.match(readFileSync(join(fake, "deployed.jsonc"), "utf8"), new RegExp("a".repeat(32)));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(fake, "secrets.json"), "utf8"))).sort(), ["ALERT_EMAIL", "TYPESAFE_API_KEY"]);
  assert.ok(!existsSync(join(root, "out/db-password")));
  noSecretAnywhere();
});

test("running again with nothing new keeps everything", async () => {
  state.requests.length = 0;
  const run = await setup();
  assert.equal(run.code, 0, run.output);
  assert.equal(state.configs[0].origin.password, passwords[0]);
  assert.ok(!state.requests.some((r) => r.method === "POST"));
  assert.equal(state.configs.length, 1);
});

test("a new password: --sql-only, then a normal run", async () => {
  await setup({}, "--sql-only");
  passwords.push(saved());
  assert.notEqual(passwords[1], passwords[0]);
  const run = await setup(first);
  assert.equal(run.code, 0, run.output);
  assert.equal(state.configs[0].origin.password, passwords[1]);
  noSecretAnywhere();
});

test("the SCRAM verifier and the address", () => {
  assert.match(scramVerifier("pencil", Buffer.from("salt"), 4096), /^SCRAM-SHA-256\$4096:c2FsdA==\$/);
  assert.equal(watchOrigin("postgresql://postgres@h.test/postgres").user, "printio_watch");
  assert.throws(() => watchOrigin("postgresql://postgres.x@h.test:6543/postgres"), /SESSION/);
  assert.throws(() => watchOrigin("postgresql://other:secretpw@h.test/postgres"), (e: Error) => !e.message.includes("secretpw"));
});
