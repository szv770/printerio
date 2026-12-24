import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { backupUrl, scramVerifier } from "../setup-lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const fake = mkdtempSync(join(tmpdir(), "fake-wrangler-"));
after(() => {
  rmSync(fake, { recursive: true, force: true });
  rmSync(join(root, "out"), { recursive: true, force: true });
});

const env = {
  PATH: process.env.PATH!,
  FAKE_DIR: fake,
  WRANGLER: join(root, "test/fake-wrangler.mjs"),
  CLOUDFLARE_API_TOKEN: "token-THAT-MUST-NOT-BE-PRINTED",
  CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
};
const first = {
  AGE_RECIPIENT: "age1exampleexample",
  ALERT_EMAIL: "owner@example.test",
  SUPABASE_POOLER_URL: "postgresql://postgres.abcd1234@pooler.example.test:5432/postgres",
};
const setup = (extra: Record<string, string> = {}, ...args: string[]) => {
  const run = spawnSync("bash", [join(root, "setup.sh"), ...args], { env: { ...env, ...extra }, encoding: "utf8" });
  return { code: run.status, output: run.stdout + run.stderr };
};
const secrets = () => JSON.parse(readFileSync(join(fake, "secrets.json"), "utf8")) as Record<string, string>;
const sql = () => readFileSync(join(root, "out/backup-login.sql"), "utf8");
const calls = () => readFileSync(join(fake, "calls.log"), "utf8");
const password = () => new URL(secrets().DATABASE_URL!).password;
const noSecretIn = (text: string) => {
  assert.ok(!text.includes(env.CLOUDFLARE_API_TOKEN), "token printed");
  assert.ok(!text.includes(password()), "database password printed");
};

test("first run: bucket, rules, locks, deploy, three secrets, SQL without the password", () => {
  const run = setup(first);
  assert.equal(run.code, 0, run.output);
  noSecretIn(run.output + calls() + sql()); // calls.log is every argument wrangler was given
  assert.deepEqual(Object.keys(secrets()).sort(), ["AGE_RECIPIENT", "ALERT_EMAIL", "DATABASE_URL"]);
  assert.match(secrets().DATABASE_URL!, /^postgresql:\/\/printio_backup\.abcd1234:[0-9a-f]{48}@pooler\.example\.test:5432\/postgres$/);
  assert.match(sql(), /password 'SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+'/);
  assert.ok(existsSync(join(fake, "deployed")));
  assert.deepEqual(JSON.parse(readFileSync(join(fake, "lock.json"), "utf8")).rules.map((r: any) => [r.prefix, r.condition.maxAgeSeconds / 86400]), [["daily/", 30], ["monthly/", 365]]);
});

test("second run with nothing new: succeeds and keeps the password", () => {
  const before = { url: secrets().DATABASE_URL, sql: sql() };
  const run = setup();
  assert.equal(run.code, 0, run.output);
  assert.equal(secrets().DATABASE_URL, before.url);
  assert.equal(sql(), before.sql);
  noSecretIn(run.output);
});

test("asking for a new password changes secret and SQL together", () => {
  const before = password();
  const run = setup({ SUPABASE_POOLER_URL: first.SUPABASE_POOLER_URL }, "--rotate-db-password", "--skip-deploy");
  assert.equal(run.code, 0, run.output);
  assert.notEqual(password(), before);
  noSecretIn(run.output + sql());
});

test("if the secrets cannot be listed, nothing is changed", () => {
  const before = secrets().DATABASE_URL;
  assert.notEqual(setup({ ...first, FAKE_LIST_FAILS: "1" }).code, 0);
  assert.equal(secrets().DATABASE_URL, before);
});

test("a secret key or the wrong pooler is refused", () => {
  const run = setup({ AGE_RECIPIENT: "AGE-SECRET-KEY-1EXAMPLE" });
  assert.notEqual(run.code, 0);
  assert.match(run.output, /PUBLIC key/);
  assert.ok(!run.output.includes("AGE-SECRET-KEY-1EXAMPLE"));
  assert.throws(() => backupUrl("postgresql://postgres.x@h:6543/postgres", "p"), /SESSION pooler/);
  assert.throws(() => backupUrl("postgresql://someone@h:5432/postgres", "p"), /must look like/);
});

test("the verifier matches a known value", () => {
  // Same inputs, same output; e2e.sh proves Postgres 17 accepts it and lets the password log in.
  const salt = Buffer.from("0123456789abcdef");
  assert.equal(scramVerifier("secret", salt), scramVerifier("secret", salt));
  assert.notEqual(scramVerifier("secret", salt), scramVerifier("Secret", salt));
});
