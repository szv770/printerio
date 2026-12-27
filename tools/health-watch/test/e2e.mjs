// End to end on this machine: a real database with every repo migration, the login SQL, the Worker under "wrangler dev"
// with its simulated mail, and a stand-in for Jev. Needs Docker. Touches no live service, unless REAL_JEV=1: then the
// stand-in passes the made-up facts on to the real Jev (TYPESAFE_API_KEY; NODE_USE_ENV_PROXY=1 behind a proxy).
//   npm run e2e
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { scramVerifier } from "../setup-lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const repo = join(root, "../..");
const tmp = mkdtempSync(join(tmpdir(), "watch-e2e-"));
const DB = "printio-watch-e2e-db";
const [DB_PORT, PORT, JEV_PORT] = [58529, 58787, 58788];
const password = randomBytes(24).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...args) => execFileSync("docker", args, { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const psql = (sql, user = "supabase_admin", pw = "localtrialpw") =>
  execFileSync("docker", ["exec", "-i", "-e", `PGPASSWORD=${pw}`, DB, "psql", "-q", "-At", "-h", "localhost", "-U", user, "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: sql, stdio: ["pipe", "pipe", "pipe"] })
    .toString()
    .trim();
const healthy = async () => {
  for (let i = 0; i < 60 && docker("inspect", "-f", "{{.State.Health.Status}}", DB) !== "healthy"; i++) await sleep(1000);
};

// --- Jev stand-in
let jevMode = process.env.REAL_JEV ? "real" : "developer";
const jevBodies = [];
const jevAnswers = [];
const jev = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", async () => {
    jevBodies.push(raw);
    if (jevMode === "down") return req.socket.destroy();
    let answer = { answers: { developer: { noul: jevMode === "developer" ? 0.83 : 0.1 } }, usage: { input_tokens: 430 } };
    if (jevMode === "real") {
      const real = await fetch("https://api.typesafe.ai/v1/systemone", {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.TYPESAFE_API_KEY || "dummy"}`, "content-type": "application/json" },
        body: raw,
      });
      answer = await real.json();
    }
    jevAnswers.push(answer.answers?.developer?.noul);
    res.end(JSON.stringify(answer));
  });
});

// --- the Worker
let wrangler;
let log = "";
const mails = [];
let seenMails = 0;
/** The simulated mail binding writes each text to a file and prints its path. */
function readMails() {
  const clean = log.replace(/\x1b\[[0-9;]*m/g, "");
  const found = [...clean.matchAll(/send_email binding called[\s\S]*?(?=send_email binding called|$)/g)].map((m) => m[0]);
  return found.map((block) => {
    const subject = block.match(/Subject: (.*)/)?.[1]?.trim();
    const file = block.match(/Text: (\S+)/)?.[1];
    return { subject, text: file ? readFileSync(file, "utf8") : "" };
  });
}
async function look(at) {
  const lines = () => log.split("\n").filter((l) => l.includes('"database"'));
  const before = lines().length;
  const res = await fetch(`http://127.0.0.1:${PORT}/cdn-cgi/handler/scheduled?cron=*%2F5+*+*+*+*&time=${Date.parse(at)}`);
  assert.equal(res.status, 200, await res.text());
  for (let i = 0; i < 100 && lines().length === before; i++) await sleep(100);
  await sleep(300);
  const all = readMails();
  const fresh = all.slice(seenMails);
  seenMails = all.length;
  mails.push(...fresh);
  const counts = JSON.parse(lines().at(-1).slice(lines().at(-1).indexOf("{")));
  return { counts, mails: fresh };
}
const TUESDAY = "2026-12-29T17:00:00Z"; // noon in New York
const SHABBOS = "2027-01-02T17:00:00Z";
const SUNDAY = "2027-01-03T17:00:00Z";
const PESACH = "2027-04-22T16:00:00Z"; // a Thursday

const problems = (school) =>
  psql(`select kind || ':' || audience || '/' || decided_by || (case when solved_at is null then '' else ':solved' end) from health_problems h join organizations o on o.id = h.organization_id where o.name = '${school}' order by opened_at`)
    .split("\n")
    .filter(Boolean);
const A = "Aspen Test School";
const B = "Birch Test School";
let ids = {};
function calm() {
  psql(`delete from print_jobs; delete from health_problems; delete from support_settings;
    update agents set last_seen_at = now(), web_update_status = null;
    update printers set status = 'online', status_code = 10001, last_status_at = now();`);
}
function fail(school, error, times) {
  const s = ids[school];
  for (let i = 0; i < times; i++) {
    psql(`insert into print_jobs(organization_id,created_by,printer_id,printer_profile_id,status,original_file_path,original_file_name,source_pdf_pages,file_size_bytes,copies,color_mode,duplex,paper_size,estimated_printed_sides,estimated_physical_sheets,policy_action,error_message)
      values('${s.org}','${s.user}','${s.printer}','${s.profile}','failed','x/${i}','Secret Worksheet ${i}.pdf',1,1,1,'bw',false,'letter',1,1,'allow',$e$${error}$e$)`);
  }
}
/** As if the condition had not been seen for 20 minutes. */
const age = () => psql("update health_problems set last_seen_at = now() - interval '20 minutes' where solved_at is null");
const passed = [];
const step = async (name, run) => {
  await run();
  passed.push(name);
  console.log(`ok  ${name}`);
};

async function main() {
  console.log("database...");
  docker("run", "-d", "--name", DB, "-p", `127.0.0.1:${DB_PORT}:5432`, "-e", "POSTGRES_PASSWORD=localtrialpw", "supabase/postgres:17.6.1.106");
  await healthy();
  // The same stand-ins for Storage and Realtime as tools/cf-trial/stack.sh.
  const stubs = readFileSync(join(repo, "tools/cf-trial/stack.sh"), "utf8").match(/su supabase_admin <<'SQL'\n([\s\S]*?)\nSQL\n/)[1];
  psql(stubs.replace(/^alter role .*$/gm, ""));
  for (const f of readdirSync(join(repo, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    psql(readFileSync(join(repo, "supabase/migrations", f), "utf8"), "postgres");
  }
  const login = readFileSync(join(root, "sql/watch-login.sql"), "utf8").replace("password '__PASSWORD__'", () => `password '${scramVerifier(password)}'`);
  psql(login, "postgres");
  psql(login, "postgres");
  for (const [n, name] of [[1, A], [2, B]]) {
    const org = psql(`insert into organizations(name,slug) values('${name}','e2e-${n}') returning id`);
    psql(`insert into organization_settings(organization_id) values('${org}') on conflict do nothing`);
    const user = psql(`insert into auth.users(id,email) values(gen_random_uuid(),'u${n}@example.test') returning id`);
    psql(`insert into profiles(id,email) values('${user}','u${n}@example.test') on conflict do nothing`);
    const printer = psql(`insert into printers(organization_id,name,location) values('${org}','Secret Copier ${n}','Office') returning id`);
    const agent = psql(`insert into agents(organization_id,name,status,last_seen_at) values('${org}','Secret Server ${n}','active',now()) returning id`);
    const profile = psql(`insert into printer_profiles(printer_id,agent_id,key,label,windows_queue_name,is_default) values('${printer}','${agent}','standard','Standard','Q-${n}',true) returning id`);
    ids[name] = { org, user, printer, profile };
  }

  await step("printio_watch: the 8 watch functions and nothing else", () => {
    const as = (sql) => psql(sql, "printio_watch", password);
    assert.equal(as("show statement_timeout"), "10s");
    for (const t of ["public.organizations", "public.print_jobs", "public.profiles", "public.health_problems", "public.health_watch", "auth.users"]) {
      assert.throws(() => as(`select 1 from ${t} limit 1`), /Command failed/, t);
    }
    const reach = psql(`select 'f', n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname not in ('pg_catalog','information_schema') and has_schema_privilege('printio_watch', n.oid, 'usage') and has_function_privilege('printio_watch', p.oid, 'execute')
      union all select 'r', n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r','v','m','p','f') and n.nspname not in ('pg_catalog','information_schema') and has_schema_privilege('printio_watch', n.oid, 'usage')
          and has_table_privilege('printio_watch', c.oid, 'select,insert,update,delete')`).split("\n").sort();
    assert.deepEqual(reach, ["finish", "jev_done", "jev_take", "mail_due", "mailed", "report", "snapshot", "solve"].map((f) => `f|watch.${f}`));
  });

  await new Promise((r) => jev.listen(JEV_PORT, "127.0.0.1", r));
  const envFile = join(tmp, "env");
  writeFileSync(envFile, `ALERT_EMAIL=owner@example.test\nTYPESAFE_API_KEY=dummy\nJEV_URL=http://127.0.0.1:${JEV_PORT}\nTEST_CLOCK=1\n`);
  console.log("wrangler dev...");
  wrangler = spawn(join(root, "node_modules/.bin/wrangler"), ["dev", "--port", String(PORT), "--env-file", envFile, "--persist-to", join(tmp, "state")], {
    cwd: root,
    detached: true,
    env: {
      ...process.env,
      HTTP_PROXY: "",
      HTTPS_PROXY: "",
      http_proxy: "",
      https_proxy: "",
      NODE_USE_ENV_PROXY: "",
      WRANGLER_SEND_METRICS: "false",
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: `postgresql://printio_watch:${password}@127.0.0.1:${DB_PORT}/postgres`,
    },
  });
  wrangler.stdout.on("data", (d) => (log += d));
  wrangler.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 60 && !/Ready on/.test(log); i++) await sleep(500);
  assert.match(log, /Ready on/);

  await step("all fine: no mail", async () => {
    calm();
    const r = await look(TUESDAY);
    assert.deepEqual([r.counts.schools, r.counts.reported, r.mails.length], [2, 0, 0]);
  });

  await step("offline server: one mail; second look none; back online: Solved", async () => {
    psql(`update agents set last_seen_at = now() - interval '40 minutes' where organization_id = '${ids[A].org}'`);
    const first = await look(TUESDAY);
    assert.deepEqual(first.mails.map((m) => m.subject), [`Printio: ${A}: print server offline`]);
    assert.ok(first.mails[0].text.endsWith(`Who decided: Printio's rules\nhttps://beta.printio.app/platform/schools/${ids[A].org}`), first.mails[0].text);
    assert.equal((await look(TUESDAY)).mails.length, 0);
    psql("update agents set last_seen_at = now()");
    const back = await look(TUESDAY);
    assert.deepEqual(back.mails.map((m) => m.subject), [`Printio: ${A}: Solved, print server offline`]);
    assert.equal((await look(TUESDAY)).mails.length, 0);
    assert.deepEqual(problems(A), ["server_offline:team/rule:solved"]);
  });

  await step("crash loop", async () => {
    calm();
    fail(A, "agent restarted while this job was printing and it could not be resumed", 3);
    const r = await look(TUESDAY);
    assert.deepEqual(r.mails.map((m) => m.subject), [`Printio: ${A}: print server keeps restarting`]);
    assert.equal((await look(TUESDAY)).mails.length, 0);
  });

  await step("out of paper: the school only, no mail; solved after 15 quiet minutes", async () => {
    calm();
    psql(`update printers set status = 'error', status_code = 41001 where organization_id = '${ids[A].org}'`);
    assert.equal((await look(TUESDAY)).mails.length, 0);
    assert.deepEqual(problems(A), ["printer:school/rule"]);
    psql("update printers set status = 'online', status_code = 10001");
    await look(TUESDAY);
    assert.deepEqual(problems(A), ["printer:school/rule"]);
    age();
    assert.equal((await look(TUESDAY)).mails.length, 0);
    assert.deepEqual(problems(A), ["printer:school/rule:solved"]);
  });

  await step("unclear case: asked once, with numbers only", async () => {
    calm();
    jevBodies.length = 0;
    fail(A, "queue 'Secret Queue' not found", 6);
    const r = await look(TUESDAY);
    assert.equal(r.counts.asked, 1);
    assert.equal(jevBodies.length, 1);
    assert.doesNotMatch(jevBodies[0], /Secret|Aspen|Worksheet|Copier/);
    const noul = jevAnswers.at(-1);
    console.log(`    Jev (${jevMode}) said ${noul}; stored: ${problems(A)}`);
    if (noul > 0.3) assert.equal(r.mails.length, 1);
    else assert.equal(r.mails.length, 0);
    if (r.mails[0]) assert.match(r.mails[0].text, noul >= 0.6 ? /Who decided: Jev, \d+% sure/ : /Not clear, so you are told/);
    assert.equal((await look(TUESDAY)).counts.asked, 0);
    assert.equal(psql("select jev_calls >= 1 and jev_tokens > 0 and jev_failed = 0 from health_watch"), "t");
  });

  await step("Jev says the school can fix it: no mail", async () => {
    calm();
    jevMode = "school";
    fail(A, "connect ECONNREFUSED 10.0.0.9:9100", 6);
    assert.equal((await look(TUESDAY)).mails.length, 0);
    assert.deepEqual(problems(A), ["jobs_failing:school/jev"]);
  });

  await step("Jev unreachable: told anyway", async () => {
    calm();
    jevMode = "down";
    fail(A, "connect ECONNREFUSED 10.0.0.9:9100", 6);
    const r = await look(TUESDAY);
    assert.equal(r.mails.length, 1);
    assert.match(r.mails[0].text, /Not clear, so you are told to be safe/);
    assert.deepEqual(problems(A), ["jobs_failing:team/unsure"]);
    assert.equal(psql("select jev_failed > 0 from health_watch"), "t");
  });

  await step("Look only off: nothing", async () => {
    calm();
    psql(`insert into support_settings(organization_id, look_enabled) values('${ids[A].org}', false)`);
    psql(`update agents set last_seen_at = now() - interval '2 hours' where organization_id = '${ids[A].org}'`);
    const r = await look(TUESDAY);
    assert.deepEqual([r.counts.schools, r.mails.length, problems(A).length], [1, 0, 0]);
  });

  await step("Shabbos and Yom Tov: recorded and held, then sent", async () => {
    calm();
    psql(`update agents set last_seen_at = now() - interval '40 minutes' where organization_id = '${ids[B].org}'`);
    for (const at of [SHABBOS, PESACH]) {
      const held = await look(at);
      assert.deepEqual([held.counts.held, held.mails.length], [1, 0], at);
    }
    assert.deepEqual(problems(B), ["server_offline:team/rule"]);
    const sent = await look(SUNDAY);
    assert.deepEqual(sent.mails.map((m) => m.subject), [`Printio: ${B}: print server offline`]);
  });

  await step("Look only turned off with an open problem and an owed mail: closed, no mail", async () => {
    calm();
    psql(`update agents set last_seen_at = now() - interval '40 minutes' where organization_id = '${ids[A].org}'`);
    assert.equal((await look(SHABBOS)).counts.held, 1);
    psql(`insert into support_settings(organization_id, look_enabled) values('${ids[A].org}', false)`);
    const r = await look(SUNDAY);
    assert.deepEqual([r.counts.owed, r.mails.length], [0, 0]);
    assert.deepEqual(problems(A), ["server_offline:team/rule:solved"]);
    assert.equal((await look(SUNDAY)).mails.length, 0);
  });

  await step("database unreachable: one mail at the third look, one when back", async () => {
    calm();
    docker("stop", "-t", "2", DB);
    const got = [];
    for (let i = 0; i < 4; i++) got.push((await look(TUESDAY)).mails.map((m) => m.subject));
    assert.deepEqual(got, [[], [], ["Printio: the watcher cannot reach the database"], []]);
    docker("start", DB);
    await healthy();
    const back = await look(TUESDAY);
    assert.deepEqual(back.mails.map((m) => m.subject), ["Printio: Solved, the watcher reaches the database again"]);
  });

  await step("the logs hold counts only", () => {
    const ours = log.split("\n").filter((l) => l.includes('"database"')).join("\n");
    assert.ok(ours.length > 0);
    assert.doesNotMatch(ours, /Aspen|Birch|Secret|ECONNREFUSED|queue/);
    assert.notEqual(psql("select last_run_at from health_watch"), "");
  });
  console.log(`\nPASS: ${passed.length} steps, ${mails.length} mails`);
}

try {
  await main();
} catch (error) {
  console.error(log.slice(-3000));
  console.error(error);
  process.exitCode = 1;
} finally {
  if (wrangler) {
    try {
      process.kill(-wrangler.pid);
    } catch {}
  }
  jev.close();
  jev.closeAllConnections();
  try {
    docker("rm", "-f", DB);
  } catch {}
  rmSync(tmp, { recursive: true, force: true });
}
