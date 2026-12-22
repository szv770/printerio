// School-server spike checks: the app's own client library (supabase-js, from apps/web) talking to plain PostgREST with
// server-signed JWTs, against the real migrations. Each check prints PASS/FAIL; exit code 1 on any failure.
import { createRequire } from "node:module";
import { createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../../apps/web/package.json"));
const { createClient } = require("@supabase/supabase-js");
const { PSQL_URL, API_URL: PGRST_URL, JWT_SECRET } = process.env;

// supabase-js always calls <url>/rest/v1/<table>; PostgREST serves <table> at its root. Finding: a school server needs this
// prefix mapped (a Next.js rewrite or the same few lines as this proxy). Anything outside /rest/v1/ is refused here.
const proxy = http.createServer((req, res) => {
  if (!req.url.startsWith("/rest/v1/")) return res.writeHead(404).end();
  const target = new URL(req.url.slice("/rest/v1".length), PGRST_URL);
  const up = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", () => res.writeHead(502).end());
  req.pipe(up);
});
await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
const API_URL = `http://127.0.0.1:${proxy.address().port}`;

const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
function jwt(claims, secret = JWT_SECRET) {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 });
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
}
// supabase-js sends `apikey` + Authorization; PostgREST only reads Authorization.
const client = (token) =>
  createClient(API_URL, token ?? "anon-key-unused", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    db: { schema: "public" },
  });
const asUser = (id) => client(jwt({ sub: id, role: "authenticated", aud: "authenticated" }));

const sql = (q) => execFileSync("psql", [PSQL_URL, "-v", "ON_ERROR_STOP=1", "-qAt", "-c", q], { encoding: "utf8" }).trim();

const U = { adminA: randomUUID(), memberA: randomUUID(), adminB: randomUUID() };
const O = { a: randomUUID(), b: randomUUID() };
const P = { a: randomUUID(), b: randomUUID() };
sql(`
insert into auth.users (id, email, email_confirmed_at) values
  ('${U.adminA}', 'admin@a.test', now()), ('${U.memberA}', 'member@a.test', now()), ('${U.adminB}', 'admin@b.test', now());
insert into public.profiles (id, email) select id, email from auth.users on conflict (id) do nothing;
insert into public.organizations (id, name, slug) values ('${O.a}', 'School A', 'school-a'), ('${O.b}', 'School B', 'school-b');
insert into public.organization_members (user_id, organization_id, role) values
  ('${U.adminA}', '${O.a}', 'org_admin'), ('${U.memberA}', '${O.a}', 'staff'), ('${U.adminB}', '${O.b}', 'org_admin');
insert into public.printers (id, organization_id, name) values ('${P.a}', '${O.a}', 'Printer A'), ('${P.b}', '${O.b}', 'Printer B');
`);

let failed = 0;
async function check(name, fn) {
  try {
    const ok = await fn();
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
    if (!ok) failed++;
  } catch (e) {
    console.log(`FAIL  ${name}: ${e.message}`);
    failed++;
  }
}
const names = (r) => (r.error && console.log("   ", r.status, r.error.message, r.error.code, r.error.details), (r.data ?? []).map((x) => x.name).sort().join(","));

await check("anon (no token) reads no printers", async () => {
  const r = await client().from("printers").select("name");
  return (r.data ?? []).length === 0;
});
await check("member of A sees only A's printer", async () => names(await asUser(U.memberA).from("printers").select("name")) === "Printer A");
await check("admin of B sees only B's printer", async () => names(await asUser(U.adminB).from("printers").select("name")) === "Printer B");
await check("service_role sees both printers", async () => names(await client(jwt({ role: "service_role" })).from("printers").select("name")) === "Printer A,Printer B");
await check("member of A cannot rename A's printer", async () => {
  await asUser(U.memberA).from("printers").update({ name: "hacked" }).eq("id", P.a);
  return sql(`select name from printers where id = '${P.a}'`) === "Printer A";
});
await check("admin of A can rename A's printer", async () => {
  const r = await asUser(U.adminA).from("printers").update({ name: "Printer A2" }).eq("id", P.a).select("name");
  return !r.error && sql(`select name from printers where id = '${P.a}'`) === "Printer A2";
});
await check("admin of A cannot rename B's printer", async () => {
  await asUser(U.adminA).from("printers").update({ name: "hacked" }).eq("id", P.b);
  return sql(`select name from printers where id = '${P.b}'`) === "Printer B";
});
await check("member of A sees only A's members", async () => {
  const r = await asUser(U.memberA).from("organization_members").select("organization_id");
  return !r.error && r.data.length > 0 && r.data.every((m) => m.organization_id === O.a);
});
await check("a token signed with another secret is refused", async () => {
  const r = await client(jwt({ sub: U.adminA, role: "authenticated" }, "wrong-secret")).from("printers").select("name");
  return r.error !== null && (r.data ?? []).length === 0;
});
await check("a token asking for an unknown role is refused", async () => {
  const r = await client(jwt({ sub: U.adminA, role: "postgres" })).from("printers").select("name");
  return r.error !== null;
});

console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
proxy.close();
process.exit(failed === 0 ? 0 : 1);
