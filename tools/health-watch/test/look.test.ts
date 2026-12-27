import assert from "node:assert/strict";
import { test } from "node:test";
import { look, type Db, type Deps, type Reach } from "../src/look.ts";

const NOON = Date.parse("2026-12-29T17:00:00Z"); // Tuesday noon in New York
const SHABBOS = Date.parse("2027-01-02T17:00:00Z");
const school = (id: string) => ({
  id, name: id, timezone: "America/New_York", printers: [], failed: [], printed: 0, stuck: 0, open: [],
  servers: [{ status: "active", paused: false, version: null, last_seen_at: new Date(NOON - 3_600_000).toISOString(), web_state: null, web_at: null }],
});
const row = { id: "p1", school: "A", timezone: "America/New_York", kind: "server_offline", decided_by: "rule", developer_chance: null, facts: {}, opened_at: new Date(NOON).toISOString(), solved_at: null };

function fake(options: { down?: boolean; failReportFor?: string; sendFails?: boolean; due?: unknown[] } = {}) {
  const sql: string[] = [];
  const mails: string[] = [];
  let reach: Reach | undefined;
  const db: Db = {
    async query(text, values = []) {
      sql.push(text);
      if (options.failReportFor && text.includes("watch.report") && values[0] === options.failReportFor) throw new Error("boom");
      if (text.includes("snapshot")) return { rows: [{ r: [school("a"), school("b")] }] };
      if (text.includes("mail_due")) return { rows: [{ r: options.due ?? [row] }] };
      return { rows: [{ r: null }] };
    },
    async end() {
      sql.push("end");
    },
  };
  const deps: Deps = {
    connect: async () => {
      if (options.down) throw new Error("no database");
      return db;
    },
    send: async (subject) => {
      if (options.sendFails) throw new Error("mail down");
      mails.push(subject);
    },
    reach: { get: async () => reach && { ...reach }, put: async (v) => void (reach = v), delete: async () => void (reach = undefined) },
    jevKey: undefined,
    dashboard: "https://example.test",
  };
  return { deps, sql, mails, options };
}

test("order, and the connection is closed", async () => {
  const f = fake();
  const counts = await look(f.deps, NOON);
  const steps = f.sql.map((s) => s.match(/watch\.(\w+)/)?.[1] ?? s);
  assert.deepEqual(steps, ["snapshot", "report", "report", "mail_due", "mailed", "finish", "end"]);
  assert.deepEqual([counts.schools, counts.reported, counts.sent], [2, 2, 1]);
});

test("one school failing does not stop the others", async () => {
  const f = fake({ failReportFor: "a" });
  const counts = await look(f.deps, NOON);
  assert.deepEqual([counts.schoolsFailed, counts.reported, counts.sent], [1, 1, 1]);
});

test("a mail that fails is not marked, so it is sent next time", async () => {
  const f = fake({ sendFails: true });
  const counts = await look(f.deps, NOON);
  assert.equal(counts.sendFailed, 1);
  assert.ok(!f.sql.some((s) => s.includes("mailed")));
});

test("inside Shabbos the problem is recorded and the mail held", async () => {
  const f = fake();
  const counts = await look(f.deps, NOON, SHABBOS);
  assert.deepEqual([counts.reported, counts.held, counts.sent], [2, 1, 0]);
  assert.ok(!f.sql.some((s) => s.includes("mailed")));
});

test("database unreachable: one mail at the third look, one when back", async () => {
  const f = fake({ down: true, due: [] });
  for (let i = 0; i < 2; i++) await look(f.deps, NOON);
  assert.deepEqual(f.mails, []);
  for (let i = 0; i < 4; i++) await look(f.deps, NOON);
  assert.deepEqual(f.mails, ["Printio: the watcher cannot reach the database"]);
  f.options.down = false;
  await look(f.deps, NOON, SHABBOS); // back on Shabbos: held
  assert.equal(f.mails.length, 1);
  await look(f.deps, NOON);
  await look(f.deps, NOON);
  assert.deepEqual(f.mails.slice(1), ["Printio: Solved, the watcher reaches the database again"]);
});

test("a short outage says nothing", async () => {
  const f = fake({ down: true, due: [] });
  await look(f.deps, NOON);
  await look(f.deps, NOON);
  f.options.down = false;
  await look(f.deps, NOON);
  f.options.down = true;
  await look(f.deps, NOON);
  assert.deepEqual(f.mails, []);
});
