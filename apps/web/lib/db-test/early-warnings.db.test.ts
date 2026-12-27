import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { IDS, NOMEMBER, createFixture, type Fixture } from "./tenant-isolation/fixture";

/** Migration 0069 against the real schema: who reads the warnings, who writes them, and what the watcher may do. */
let fx: Fixture;
const A = IDS.A;
const B = IDS.B;
const MIGRATION = readFileSync(path.resolve(__dirname, "../../../../supabase/migrations/0069_early_warnings.sql"), "utf8");

beforeAll(async () => {
  fx = await createFixture();
}, 120_000);

/** As the watcher's own sign-in. */
async function watcher<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> {
  await fx.pg.exec("set role printio_watch");
  try {
    return (await fx.pg.query<T>(sql, params)).rows;
  } finally {
    await fx.pg.exec("reset role");
  }
}
const one = async <T,>(sql: string, params?: unknown[]) => (await watcher<{ v: T }>(sql, params))[0]!.v;
const report = (school: string, kind: string, audience: string, by: string, chance: number | null = null, facts: object = {}) =>
  one<string>(`select watch.report($1, $2, $3, $4, $5, $6) as v`, [school, kind, audience, by, chance, JSON.stringify(facts)]);
const row = async (id: string) => (await fx.admin<Record<string, unknown>>(`select * from health_problems where id = $1`, [id]))[0]!;
const denied = /permission denied|row-level security/i;

describe("who reads and writes the warnings", () => {
  it("can be applied twice", async () => {
    await fx.pg.exec(MIGRATION);
  });

  it("a school's admin sees only their own school's; nobody else signed in, or anon, sees any", async () => {
    const seen = (user: string) => fx.db.as<{ organization_id: string }>("authenticated", user, `select organization_id from health_problems`);
    expect((await seen(A.users.admin)).map((r) => r.organization_id)).toEqual([A.org]);
    expect((await seen(B.users.admin)).map((r) => r.organization_id)).toEqual([B.org]);
    for (const user of [A.users.member, A.users.approver, NOMEMBER]) expect(await seen(user)).toEqual([]);
    await expect(fx.db.as("anon", null, `select * from health_problems`)).rejects.toThrow(denied);
    await expect(fx.db.as("authenticated", A.users.admin, `select * from health_watch`)).rejects.toThrow(denied);
  });

  it("a signed-in admin cannot write, and the website server can only record who is on it", async () => {
    for (const sql of [
      `insert into health_problems (organization_id, kind, audience, decided_by) values ('${A.org}','jobs_stuck','team','rule')`,
      `update health_problems set taken_at = now()`,
      `delete from health_problems`,
    ]) {
      await expect(fx.db.as("authenticated", A.users.admin, sql)).rejects.toThrow(denied);
    }
    for (const sql of [
      `insert into health_problems (organization_id, kind, audience, decided_by) values ('${A.org}','jobs_stuck','team','rule')`,
      `update health_problems set solved_at = now()`,
      `update health_problems set told_at = now()`,
      `delete from health_problems`,
      `update health_watch set last_run_at = now()`,
    ]) {
      await expect(fx.db.as("service_role", null, sql)).rejects.toThrow(denied);
    }
    const taken = await fx.db.as(
      "service_role",
      null,
      `update health_problems set taken_at = now(), taken_by = $1 where organization_id = $2 and solved_at is null and taken_at is null returning id`,
      [A.users.admin, A.org],
    );
    expect(taken).toHaveLength(1);
  });

  it("the record a school reads takes the team's 'I'm on it' as a view line with only Look only, not as a change", async () => {
    const add = (kind: string) =>
      fx.db.as(
        "service_role",
        null,
        `insert into support_events (organization_id, actor_name, kind, needs, what) values ($1, 'Pat (Owner)', $2, 'look', 'x')`,
        [A.org, kind],
      );
    await expect(add("change")).rejects.toThrow(/no live support access/);
    await add("view");
  });
});

describe("the watcher's sign-in", () => {
  const FUNCTIONS = [
    `select watch.snapshot()`,
    `select watch.report('${A.org}','printer','school','rule',null,'{}')`,
    `select watch.solve('${A.org}')`,
    `select watch.mail_due()`,
    `select watch.mailed('${A.org}', false)`,
    `select watch.jev_take(1)`,
    `select watch.jev_done(1, true)`,
    `select watch.finish()`,
  ];

  it("nobody else can call anything in the schema watch", async () => {
    const found = await fx.admin(`select 1 from pg_proc where pronamespace = 'watch'::regnamespace`);
    expect(found).toHaveLength(FUNCTIONS.length);
    for (const sql of FUNCTIONS) {
      await expect(fx.db.as("anon", null, sql)).rejects.toThrow(denied);
      await expect(fx.db.as("authenticated", A.users.admin, sql)).rejects.toThrow(denied);
      await expect(fx.db.as("service_role", null, sql)).rejects.toThrow(denied);
    }
  });

  it("reads and writes no table, and calls no other function of the app", async () => {
    const tables = await fx.admin<{ t: string }>(
      `select format('%I.%I', n.nspname, c.relname) as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public','private') and c.relkind in ('r','p','v','m')`,
    );
    expect(tables.length).toBeGreaterThan(20);
    const can = await fx.admin<{ t: string }>(
      `select t from unnest($1::text[]) t, unnest(array['SELECT','INSERT','UPDATE','DELETE']) p where has_table_privilege('printio_watch', t, p)`,
      [tables.map((x) => x.t)],
    );
    expect(can).toEqual([]);
    await expect(watcher(`select * from public.health_problems`)).rejects.toThrow(denied);
    await expect(watcher(`select public.support_live_grant('${A.org}')`)).rejects.toThrow(denied);
  });
});

describe("what the watcher does", () => {
  it("report opens once, refreshes, moves to the team and never back", async () => {
    const first = await report(A.org, "jobs_failing", "school", "rule", null, { failed: 3 });
    expect(await report(A.org, "jobs_failing", "team", "jev", 0.83, { failed: 5 })).toBe(first);
    expect(await row(first)).toMatchObject({ audience: "team", decided_by: "jev", developer_chance: "0.830", facts: { failed: 5 } });
    await report(A.org, "jobs_failing", "school", "rule", null, { failed: 6 });
    expect(await row(first)).toMatchObject({ audience: "team", decided_by: "jev", developer_chance: "0.830", facts: { failed: 6 } });
  });

  it("owes one mail for a new team problem and one once it is solved; solving frees the kind", async () => {
    // The shared fixture pauses both schools; no mail is owed for a paused one.
    await fx.admin(`delete from school_pauses`);
    const id = await report(B.org, "update_failed", "team", "rule");
    const due = async () => (await one<{ id: string }[]>(`select watch.mail_due() as v`)).map((d) => d.id);
    expect(await due()).toContain(id);
    await watcher(`select watch.mailed($1, false)`, [id]);
    expect(await due()).not.toContain(id);
    await watcher(`select watch.solve($1)`, [id]);
    expect(await due()).toContain(id);
    await watcher(`select watch.mailed($1, true)`, [id]);
    expect(await due()).not.toContain(id);
    expect(await report(B.org, "update_failed", "team", "rule")).not.toBe(id);
  });

  it("counts Jev calls up to the limit and starts again on a new day", async () => {
    const take = () => one<boolean>(`select watch.jev_take(2) as v`);
    expect([await take(), await take(), await take()]).toEqual([true, true, false]);
    await watcher(`select watch.jev_done(500, false)`);
    const state = () => fx.admin(`select jev_calls, jev_tokens::int as jev_tokens, jev_failed from health_watch`);
    expect(await state()).toEqual([{ jev_calls: 2, jev_tokens: 500, jev_failed: 1 }]);
    await fx.admin(`update health_watch set jev_day = current_date - 1`);
    expect(await take()).toBe(true);
    expect(await state()).toEqual([{ jev_calls: 1, jev_tokens: 0, jev_failed: 0 }]);
    expect(await one<boolean>(`select watch.jev_take(0) as v`)).toBe(false);
  });

  it("looks only at schools that are not paused and have Look only on", async () => {
    const names = async () => (await one<{ id: string }[]>(`select watch.snapshot() as v`)).map((s) => s.id).sort();
    await fx.admin(`delete from school_pauses`);
    await fx.admin(`delete from support_settings`);
    expect(await names()).toEqual([A.org, B.org].sort());
    await fx.admin(`insert into school_pauses (organization_id) values ($1)`, [A.org]);
    expect(await names()).toEqual([B.org]);
    await fx.admin(`delete from school_pauses`);
    await fx.pg.exec("alter table support_settings disable trigger user");
    await fx.admin(`insert into support_settings (organization_id, look_enabled) values ($1, false)`, [B.org]);
    await fx.pg.exec("alter table support_settings enable trigger user");
    expect(await names()).toEqual([A.org]);
  });

  it("owes no mail for a paused or closed school, and finish closes what was open there without a Solved", async () => {
    await fx.admin(`delete from school_pauses`);
    await fx.admin(`delete from support_settings`);
    await fx.admin(`delete from health_problems`);
    const a = await report(A.org, "server_offline", "team", "rule");
    const b = await report(B.org, "server_offline", "team", "rule");
    await watcher(`select watch.mailed($1, false)`, [b]);
    await watcher(`select watch.solve($1)`, [b]);
    const due = () => one<{ id: string; school_id: string }[]>(`select watch.mail_due() as v`);
    expect((await due()).map((d) => [d.id, d.school_id]).sort()).toEqual([[a, A.org], [b, B.org]].sort());

    await fx.admin(`insert into school_pauses (organization_id) values ($1)`, [A.org]);
    await fx.pg.exec("alter table support_settings disable trigger user");
    await fx.admin(`insert into support_settings (organization_id, look_enabled) values ($1, false)`, [B.org]);
    await fx.pg.exec("alter table support_settings enable trigger user");
    expect(await due()).toEqual([]);

    const c = await report(B.org, "printer", "school", "rule");
    await watcher(`select watch.finish()`);
    for (const id of [a, c]) {
      const closed = await row(id);
      expect(closed.solved_at).not.toBeNull();
      // The same moment: that is how the website tells a silent close from a real "Solved".
      expect(closed.solved_told_at).toEqual(closed.solved_at);
    }
    await fx.admin(`delete from school_pauses`);
    await fx.admin(`delete from support_settings`);
    expect(await due()).toEqual([expect.objectContaining({ id: b })]);
  });
});
