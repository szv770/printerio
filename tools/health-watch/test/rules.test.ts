import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ABSENT_MS, BUILD_STALE_MS, evaluate, ONLINE_MS, PRINTER_FRESH_MS, type Kind, type OpenProblem, type School } from "../src/rules.ts";

const NOW = Date.parse("2026-12-29T15:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const server = (seen: number | null = 1, more: Partial<School["servers"][number]> = {}) => ({
  status: "active", paused: false, version: "1.0.0", last_seen_at: seen === null ? null : ago(seen), web_state: null, web_at: null, ...more,
});
const printer = (status = "online", code: number | null = 10001, reported = 1) => ({ status, status_code: code, last_status_at: ago(reported) });
const ERR = {
  restarted: "agent restarted while this job was printing and it could not be resumed",
  silent: "Agent lease expired mid-operation (agent likely disconnected or crashed).",
  attention: "[printio:printer-error v1 code=41001] Load paper",
  queue: "queue 'Q-a' not found",
  download: "download failed: 403",
  send: "SumatraPDF exit code 1",
  network: "connect ECONNREFUSED 10.0.0.5:9100",
  other: "something odd",
};
const failed = (error: string, times: number) => Array.from({ length: times }, () => ({ at: ago(10), error }));
const school = (more: Partial<School> = {}): School => ({
  id: "school-1", name: "Aspen", timezone: "America/New_York", servers: [server()], printers: [printer()], failed: [], printed: 3, stuck: 0, open: [], ...more,
});
const open = (kind: Kind, more: Partial<OpenProblem> = {}): OpenProblem => ({
  id: `p-${kind}`, kind, audience: "team", decided_by: "rule", developer_chance: null, facts: {}, opened_at: ago(60), last_seen_at: ago(5), told_at: ago(55), ...more,
});
const run = (s: School) => evaluate(s, NOW);
/** "kind:audience/decidedBy" or "kind:ask" */
const said = (s: School) => run(s).report.map((r) => `${r.kind}:${r.verdict ? `${r.verdict.audience}/${r.verdict.decidedBy}` : "ask"}`);

test("the numbers are the website's", () => {
  const read = (p: string) => readFileSync(new URL(`../../../apps/web/lib/${p}`, import.meta.url), "utf8");
  const value = (file: string, name: string) => Number(read(file).match(new RegExp(`${name} = (\\d+) \\* 60_000`))![1]) * 60_000;
  assert.equal(value("agent-detail.ts", "AGENT_ONLINE_WINDOW_MS"), ONLINE_MS);
  assert.equal(value("printers/home-status.ts", "STATUS_STALE_MS"), PRINTER_FRESH_MS);
  assert.equal(value("web-update-status.ts", "WEB_BUILD_STALE_MS"), BUILD_STALE_MS);
});

test("a fine school says nothing", () => assert.deepEqual(run(school()), { report: [], solve: [] }));

test("offline: only when ALL servers that ever connected are unseen for 30 minutes", () => {
  assert.deepEqual(said(school({ servers: [server(30), server(45), server(null)] })), ["server_offline:team/rule"]);
  assert.deepEqual(said(school({ servers: [server(29)] })), []);
  assert.deepEqual(said(school({ servers: [server(90), server(1)] })), []);
  assert.deepEqual(said(school({ servers: [server(90), server(1, { status: "disabled" })] })), ["server_offline:team/rule"]);
  assert.deepEqual(said(school({ servers: [server(null)] })), []);
  assert.deepEqual(said(school({ servers: [] })), []);
});

test("while offline nothing else opens, and nothing else counts as solved", () => {
  const s = school({
    servers: [server(40, { web_state: "failed" })],
    failed: failed(ERR.silent, 9),
    stuck: 5,
    open: [open("printer", { audience: "school", last_seen_at: ago(40), facts: { printers: 1 } }), open("jobs_failing", { last_seen_at: ago(40) })],
  });
  const out = run(s);
  assert.deepEqual(said(s), ["server_offline:team/rule", "printer:school/rule", "jobs_failing:team/rule"]);
  assert.deepEqual(out.report[1]!.facts, { printers: 1 });
  assert.deepEqual(out.solve, []);
});

test("a silent but not yet offline server solves nothing", () => {
  const s = school({ servers: [server(20)], printers: [printer("online", 10001, 20)], open: [open("printer", { last_seen_at: ago(20) })] });
  assert.deepEqual(run(s).solve, []);
  assert.equal(run(s).report.length, 1);
});

test("offline is solved as soon as a server is seen again", () => {
  assert.deepEqual(run(school({ open: [open("server_offline", { last_seen_at: ago(1) })] })).solve, ["p-server_offline"]);
});

test("the others are solved only after 15 minutes without the condition", () => {
  for (const kind of ["update_failed", "server_restarting", "jobs_stuck", "jobs_failing", "printer"] as const) {
    assert.deepEqual(run(school({ open: [open(kind, { last_seen_at: ago(10) })] })).solve, [], kind);
    assert.deepEqual(run(school({ open: [open(kind, { last_seen_at: new Date(NOW - ABSENT_MS).toISOString() })] })).solve, [`p-${kind}`], kind);
  }
});

test("flapping: trouble that comes back within 15 minutes stays one problem (one mail)", () => {
  // Looks every 5 minutes; the update shows failed every other 10 minutes. A look that sees it refreshes last_seen_at.
  let lastSeen = 0;
  for (let minute = 5; minute <= 120; minute += 5) {
    const bad = Math.floor(minute / 10) % 2 === 0;
    const s = school({ servers: [server(1, { web_state: bad ? "failed" : "done" })], open: [open("update_failed", { last_seen_at: ago(minute - lastSeen) })] });
    assert.deepEqual(run(s).solve, [], `minute ${minute}`);
    if (bad) lastSeen = minute;
  }
  // A server flapping slower than the 30 minute threshold is a new problem each time it stays away that long.
  assert.deepEqual(run(school({ servers: [server(1)], open: [open("server_offline")] })).solve, ["p-server_offline"]);
  assert.deepEqual(said(school({ servers: [server(31)] })), ["server_offline:team/rule"]);
});

test("update failed, or building too long", () => {
  assert.deepEqual(said(school({ servers: [server(1, { web_state: "failed", web_at: ago(1) })] })), ["update_failed:team/rule"]);
  assert.deepEqual(said(school({ servers: [server(1, { web_state: "building", web_at: ago(31) })] })), ["update_failed:team/rule"]);
  assert.deepEqual(said(school({ servers: [server(1, { web_state: "building", web_at: ago(29) })] })), []);
  assert.deepEqual(said(school({ servers: [server(1, { web_state: "done", web_at: ago(90) })] })), []);
});

test("three restarts in the window", () => {
  assert.deepEqual(said(school({ failed: [...failed(ERR.restarted, 2), ...failed(ERR.silent, 1)] })), ["server_restarting:team/rule"]);
  assert.deepEqual(said(school({ failed: failed(ERR.restarted, 2) })), []);
  // They are explained: no jobs_failing on top.
  assert.deepEqual(said(school({ failed: failed(ERR.restarted, 8) })), ["server_restarting:team/rule"]);
});

test("printer trouble goes to the school, only on a fresh report", () => {
  for (const p of [printer("online", 41001), printer("online", 42000), printer("offline", null), printer("error", 50000)]) {
    assert.deepEqual(said(school({ printers: [p] })), ["printer:school/rule"], JSON.stringify(p));
  }
  assert.deepEqual(said(school({ printers: [printer("error", 41001, 8)] })), []);
  assert.deepEqual(said(school({ printers: [printer("online", 30000)] })), []);
});

test("failures that are mostly the printer's belong to the printer", () => {
  assert.deepEqual(said(school({ failed: [...failed(ERR.attention, 4), ...failed(ERR.send, 1)] })), ["printer:school/rule"]);
  assert.deepEqual(said(school({ failed: failed(ERR.attention, 4) })), []);
  // With the printer known to be down, network errors are explained too.
  assert.deepEqual(said(school({ printers: [printer("offline", null)], failed: failed(ERR.network, 9) })), ["printer:school/rule"]);
});

test("jobs failing: three kinds of our own failures = team by rule, otherwise Jev", () => {
  const ours = [...failed(ERR.queue, 2), ...failed(ERR.download, 2), ...failed(ERR.send, 1)];
  assert.deepEqual(said(school({ failed: ours })), ["jobs_failing:team/rule"]);
  assert.deepEqual(said(school({ failed: ours.slice(0, 4) })), []);
  assert.deepEqual(said(school({ failed: failed(ERR.queue, 5) })), ["jobs_failing:ask"]);
  assert.deepEqual(said(school({ failed: failed(ERR.download, 7) })), ["jobs_failing:ask"]);
  assert.deepEqual(said(school({ failed: failed(ERR.network, 6) })), ["jobs_failing:ask"]);
});

test("facts hold numbers and fixed kinds, never the recorded text", () => {
  const poison = "queue 'Mrs Cohen secret.pdf' not found";
  const out = run(school({ name: "Secret School", failed: failed(poison, 6) }));
  assert.deepEqual(out.report[0]!.facts, { count: 6, failed: 6, printed: 3, kinds: { queue_missing: 6 } });
  assert.doesNotMatch(JSON.stringify(out), /Cohen|Secret|secret/);
});

test("stuck jobs: online and no printer trouble", () => {
  assert.deepEqual(said(school({ stuck: 3 })), ["jobs_stuck:ask"]);
  assert.deepEqual(said(school({ stuck: 2 })), []);
  assert.deepEqual(said(school({ stuck: 3, servers: [server(10)] })), []);
  assert.deepEqual(said(school({ stuck: 3, printers: [printer("error", 42001)] })), ["printer:school/rule"]);
  // Already open and still stuck: kept, not "solved" because a printer now shows trouble.
  const s = school({ stuck: 3, printers: [printer("error", 42001)], open: [open("jobs_stuck", { last_seen_at: ago(60) })] });
  assert.deepEqual(run(s).solve, []);
});

test("an open problem goes to Jev again only while the school has it, after an hour or when doubled", () => {
  const at = (judged: number, count: number, audience: "school" | "team" = "school") =>
    said(school({
      failed: failed(ERR.queue, count),
      open: [open("jobs_failing", { audience, decided_by: "jev", developer_chance: 0.1, facts: { judged_at: ago(judged), judged_count: 6 } })],
    }));
  assert.deepEqual(at(5, 6), ["jobs_failing:school/jev"]);
  assert.deepEqual(at(5, 11), ["jobs_failing:school/jev"]);
  assert.deepEqual(at(5, 12), ["jobs_failing:ask"]);
  assert.deepEqual(at(60, 6), ["jobs_failing:ask"]);
  assert.deepEqual(at(600, 60, "team"), ["jobs_failing:team/jev"]);
  // judged_at travels with the refreshed facts, or the hour would never pass.
  const kept = run(school({ failed: failed(ERR.queue, 7), open: [open("jobs_failing", { audience: "school", facts: { judged_at: ago(5), judged_count: 6 } })] }));
  assert.equal(kept.report[0]!.facts.judged_at, ago(5));
  assert.equal(kept.report[0]!.facts.judged_count, 6);
});
