import { describe, it, expect, beforeAll } from "vitest";
import { ACTORS, IDS, SERVICE, actorByName, createFixture, type Actor, type Fixture } from "./fixture";

/**
 * Part 4 of the isolation tests: "Help from Printio" (migration 0067). The promises the DATABASE keeps on its own:
 * only this school's active admin lets the team in or stops it; a grant cannot be made, extended or raised by anyone
 * else (not even the server's own role); and nothing is written to the record without a live grant that covers it.
 * The website side (role and second step) is in lib/platform/support-access.test.ts.
 */

let fx: Fixture;
const A = IDS.A;
const staffIds = ["super_admin", "developer", "secretary"].map((_, i) => `dddddddd-0000-4000-8000-00000000000${i + 1}`);
const staff: Actor[] = staffIds.map((userId) => ({ name: "nomember", role: "authenticated", userId, school: null, roleKey: null, rank: 0 }));

beforeAll(async () => {
  fx = await createFixture();
  for (const [i, role] of ["super_admin", "developer", "secretary"].entries()) {
    await fx.admin(`insert into auth.users (id, email) values ($1, $2)`, [staffIds[i], `${role}@platform.test`]);
    await fx.pg.exec(`begin; select set_config('request.jwt.claim.role', 'service_role', true);
      update public.profiles set platform_role = '${role}' where id = '${staffIds[i]}'; commit;`);
  }
  // The seeded grants are ended, so each test starts from "not allowed".
  await fx.pg.exec(`update support_grants set stopped_at = now()`);
  await fx.pg.exec(`delete from support_settings`);
}, 120_000);

type Step = [Actor | "superuser", string, unknown[]?];
/** Several callers inside ONE transaction, always rolled back. Returns the rows, or the error code, of each step. */
async function scene(...steps: Step[]) {
  const out: { rows: Record<string, unknown>[]; affected: number; code: string | null }[] = [];
  await fx.pg.exec("begin");
  try {
    for (const [actor, sql, params] of steps) {
      await fx.pg.exec(`reset role; savepoint s`);
      if (actor !== "superuser") {
        await fx.pg.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true)`, [actor.userId ?? "", actor.role]);
        await fx.pg.exec(`set local role ${actor.role}`);
      }
      try {
        const r = await fx.pg.query<Record<string, unknown>>(sql, params);
        out.push({ rows: r.rows, affected: r.affectedRows ?? r.rows.length, code: null });
      } catch (e) {
        await fx.pg.exec(`rollback to savepoint s`);
        out.push({ rows: [], affected: 0, code: (e as { code?: string }).code ?? "unknown" });
      }
    }
  } finally {
    await fx.pg.exec("rollback");
  }
  return out;
}

const admin = actorByName("a_admin");
const allow = (level: string, org = A.org): [string, unknown[]] => [`insert into support_grants (organization_id, level) values ($1, $2) returning id`, [org, level]];
const live = `select level, expires_at from public.support_live_grant($1)`;
const turn = (on: boolean, org = A.org): [string, unknown[]] => [
  `insert into support_settings (organization_id, look_enabled) values ($1, $2) on conflict (organization_id) do update set look_enabled = excluded.look_enabled`,
  [org, on],
];
const liveId = `select id from support_grants where organization_id = '${A.org}' and stopped_at is null`;
const note = (kind: string, needs: string, org = A.org, grant = `(${liveId})`): [string, unknown[]] => [
  `insert into support_events (organization_id, grant_id, actor_name, kind, needs, what) values ($1, ${grant}, 'P', $2, $3, 'did something')`,
  [org, kind, needs],
];
const expire = `alter table support_grants disable trigger user;
  update support_grants set granted_at = now() - interval '25 hours', expires_at = now() - interval '1 hour';
  alter table support_grants enable trigger user`;

describe("who may let the team in", () => {
  it("nobody but this school's admin: not the team, not the other school, not an approver or member, not the server", async () => {
    const outsiders = [...staff, ...ACTORS.filter((a) => a.name !== "a_admin"), SERVICE];
    for (const actor of outsiders) {
      const [made] = await scene([actor, ...allow("full")]);
      expect(made!.code, `${actor.role}/${actor.userId}`).toBe("42501");
    }
  });

  it("an admin who is no longer active in the school cannot", async () => {
    const [, made] = await scene(["superuser", `update organization_members set status = 'disabled' where user_id = $1`, [A.users.admin]], [admin, ...allow("look")]);
    expect(made!.code).toBe("42501");
  });

  it("the server's own role can read a grant but never change one (no extending, raising, or un-stopping)", async () => {
    const attempts = [
      `update support_grants set expires_at = expires_at + interval '1 day'`,
      `update support_grants set level = 'full'`,
      `update support_grants set stopped_at = null`,
      `delete from support_grants`,
    ];
    const out = await scene([admin, ...allow("look")], ...attempts.map((sql): Step => [SERVICE, sql]), [SERVICE, live, [A.org]]);
    expect(out.slice(1, 5).map((o) => o.code)).toEqual(["42501", "42501", "42501", "42501"]);
    expect(out[5]!.rows.map((r) => r.level)).toEqual(["look"]);
  });

  it("the team cannot touch or even see a school's grant through the API", async () => {
    for (const actor of staff) {
      const out = await scene(
        [admin, ...allow("look")],
        [actor, `update support_grants set level = 'full' returning id`],
        [actor, `select 1 from support_grants`],
        [actor, `select 1 from support_events`],
        [actor, `select * from public.support_live_grant($1)`, [A.org]],
      );
      expect(out[1]!.affected).toBe(0);
      expect(out[2]!.rows).toEqual([]);
      expect(out[3]!.rows).toEqual([]);
      expect(out[4]!.code).toBe("42501");
    }
  });
});

describe("a grant lasts 24 hours and only ever shrinks", () => {
  it("the times and the giver are set by the database, whatever is sent", async () => {
    const [, row] = await scene(
      [admin, `insert into support_grants (organization_id, level, expires_at, granted_at, granted_by) values ($1,'fix', now() + interval '1 year', now() + interval '1 year', $2)`, [A.org, staffIds[0]]],
      ["superuser", `select granted_by, expires_at - granted_at = interval '24 hours' as day, granted_at = now() as fresh from support_grants where stopped_at is null and organization_id = $1`, [A.org]],
    );
    expect(row!.rows).toEqual([{ granted_by: A.users.admin, day: true, fresh: true }]);
  });

  it("the admin can stop it, but not extend it, raise it or bring it back", async () => {
    const out = await scene(
      [admin, ...turn(false)],
      [admin, ...allow("look")],
      [admin, `update support_grants set expires_at = expires_at + interval '1 day' where stopped_at is null`],
      [admin, `update support_grants set level = 'full' where stopped_at is null`],
      [admin, `update support_grants set stopped_at = now() - interval '1 year' where stopped_at is null returning stopped_at = now() as now, stopped_by`],
      [SERVICE, live, [A.org]],
      [admin, `update support_grants set stopped_at = null`],
    );
    expect(out[2]!.code).toBe("42501");
    expect(out[3]!.code).toBe("42501");
    expect(out[4]!.rows).toEqual([{ now: true, stopped_by: A.users.admin }]);
    expect(out[5]!.rows).toEqual([]);
    expect(out[6]!.code).toBe("42501");
  });

  it("allowing again ends the earlier one, and an expired one is not live", async () => {
    const two = await scene([admin, ...allow("full")], [admin, ...allow("look")], [SERVICE, live, [A.org]], ["superuser", `select count(*)::int n from support_grants where organization_id = $1 and stopped_at is null`, [A.org]]);
    expect(two[2]!.rows.map((r) => r.level)).toEqual(["look"]);
    expect(two[3]!.rows).toEqual([{ n: 1 }]);
    const old = await scene([admin, ...allow("full")], ["superuser", expire.split(";")[0]!], ["superuser", expire.split(";")[1]!], ["superuser", expire.split(";")[2]!], [SERVICE, live, [A.org]]);
    // Expired: back to whatever the switch says. On (the default) gives Look only; off gives nothing.
    expect(old[4]!.rows).toEqual([{ level: "look", expires_at: null }]);
    const off = await scene([admin, ...turn(false)], [admin, ...allow("full")], ["superuser", expire.split(";")[0]!], ["superuser", expire.split(";")[1]!], ["superuser", expire.split(";")[2]!], [SERVICE, live, [A.org]]);
    expect(off[5]!.rows).toEqual([]);
  });

  it("one school's grant says nothing about another", async () => {
    const [, b] = await scene([admin, ...allow("full")], [SERVICE, live, [IDS.B.org]]);
    expect(b!.rows).toEqual([{ level: "look", expires_at: null }]);
  });
});

describe("Look only, on until the school turns it off", () => {
  it("is on for a school that has never touched it, old or new, with no time limit", async () => {
    const org = "cccccccc-0000-4000-8000-000000000998";
    const [, , mine, seeded] = await scene(
      ["superuser", `insert into organizations (id, name, slug) values ($1, 'New', 'new')`, [org]],
      ["superuser", "select 1"],
      [SERVICE, live, [org]],
      [SERVICE, live, [A.org]],
    );
    expect(mine!.rows).toEqual([{ level: "look", expires_at: null }]);
    expect(seeded!.rows).toEqual([{ level: "look", expires_at: null }]);
  });

  it("the school's admin turns it off and on, and each is recorded once", async () => {
    const out = await scene(
      [admin, ...turn(false)],
      [SERVICE, live, [A.org]],
      [admin, ...turn(false)],
      [admin, ...turn(true)],
      [SERVICE, live, [A.org]],
      [admin, `select what, actor_id from support_events where kind in ('look_on','look_off') order by created_at`],
    );
    expect(out[1]!.rows).toEqual([]);
    expect(out[4]!.rows).toEqual([{ level: "look", expires_at: null }]);
    expect(out[5]!.rows).toEqual([
      { what: "Turned Look only off", actor_id: A.users.admin },
      { what: "Turned Look only on", actor_id: A.users.admin },
    ]);
  });

  it("the team, the server and everyone else can neither turn it off nor on", async () => {
    for (const actor of [...staff, ...ACTORS.filter((a) => a.name !== "a_admin"), SERVICE]) {
      const [, off, on, state] = await scene(
        [admin, ...turn(false)],
        [actor, `update support_settings set look_enabled = true where organization_id = $1`, [A.org]],
        [actor, ...turn(true)],
        ["superuser", `select look_enabled from support_settings where organization_id = $1`, [A.org]],
      );
      expect(off!.code === "42501" || off!.affected === 0, `${actor.role}/${actor.userId}`).toBe(true);
      expect(on!.code).toBe("42501");
      expect(state!.rows).toEqual([{ look_enabled: false }]);
    }
  });

  it("a 24-hour grant goes over it, and stopping goes back to what the switch says", async () => {
    const stop = `update support_grants set stopped_at = now() where stopped_at is null`;
    for (const on of [true, false]) {
      const out = await scene([admin, ...turn(on)], [admin, ...allow("full")], [SERVICE, live, [A.org]], [admin, stop], [SERVICE, live, [A.org]]);
      expect(out[2]!.rows.map((r) => r.level)).toEqual(["full"]);
      expect(out[4]!.rows.map((r) => r.level)).toEqual(on ? ["look"] : []);
    }
  });

  it("a declined request is answered for good and allows nothing", async () => {
    const out = await scene(
      [admin, ...turn(false)],
      ["superuser", `update support_requests set answered_at = null, answer = null where organization_id = $1 and answer is null`, [A.org]],
      [admin, `update support_requests set answer = 'declined' where organization_id = $1 and answered_at is null returning answer`, [A.org]],
      [admin, `update support_requests set answer = 'allowed' where organization_id = $1 and answer = 'declined'`, [A.org]],
      [SERVICE, live, [A.org]],
      [admin, `select 1 from support_events where kind = 'declined' and organization_id = $1`, [A.org]],
    );
    expect(out[2]!.rows).toEqual([{ answer: "declined" }]);
    expect(out[3]!.code).toBe("42501");
    expect(out[4]!.rows).toEqual([]);
    expect(out[5]!.rows.length).toBe(1);
  });
});

describe("the record", () => {
  it("needs a live grant of this school that covers what was done", async () => {
    const cases: [string, Step[], string | null][] = [
      ["view with no grant and Look only off", [[admin, ...turn(false)], [SERVICE, ...note("view", "look", A.org, "null")]], "42501"],
      ["view with no grant, Look only on by default", [[SERVICE, ...note("view", "look", A.org, "null")]], null],
      ["change on Look only by default", [[SERVICE, ...note("change", "fix", A.org, "null")]], "42501"],
      ["document on Look only by default", [[SERVICE, ...note("document", "look", A.org, "null")]], "42501"],
      ["people on Look only by default", [[SERVICE, ...note("view", "full", A.org, "null")]], "42501"],
      ["view at look", [[admin, ...allow("look")], [SERVICE, ...note("view", "look")]], null],
      ["change at look", [[admin, ...allow("look")], [SERVICE, ...note("change", "fix")]], "42501"],
      ["change calling itself look", [[admin, ...allow("look")], [SERVICE, ...note("change", "look")]], "42501"],
      ["help at fix", [[admin, ...allow("fix")], [SERVICE, ...note("help", "fix")]], null],
      ["people at fix", [[admin, ...allow("fix")], [SERVICE, ...note("view", "full")]], "42501"],
      ["document at fix, calling itself look", [[admin, ...allow("fix")], [SERVICE, ...note("document", "look")]], "42501"],
      ["document at full", [[admin, ...allow("full")], [SERVICE, ...note("document", "full")]], null],
      ["another school under this grant", [[admin, ...allow("full")], [SERVICE, ...note("view", "look", IDS.B.org)]], "42501"],
      ["after stop", [[admin, ...allow("full")], ["superuser", `select set_config('x.id', (${liveId})::text, true)`], [admin, `update support_grants set stopped_at = now() where stopped_at is null`], [SERVICE, ...note("view", "look", A.org, `current_setting('x.id')::uuid`)]], "42501"],
    ];
    for (const [name, steps, code] of cases) {
      const out = await scene(...steps);
      expect(out.at(-1)!.code, name).toBe(code);
    }
  });

  it("nobody can change or remove a line, not even the database owner; the school's admin reads it", async () => {
    for (const actor of [admin, SERVICE, "superuser" as const]) {
      const out = await scene([admin, ...allow("fix")], [actor, `update support_events set what = 'nothing happened'`], [actor, `delete from support_events`]);
      expect([out[1]!.code, out[2]!.code]).toEqual(["42501", "42501"]);
    }
    const [, mine, other] = await scene(
      [admin, ...allow("fix")],
      [admin, `select kind, what from support_events where kind = 'allowed' and organization_id = $1`, [A.org]],
      [actorByName("b_admin"), `select 1 from support_events where organization_id = $1`, [A.org]],
    );
    expect(mine!.rows.at(-1)).toMatchObject({ what: "Allowed the Printio team in for 24 hours: Fix printing" });
    expect(other!.rows).toEqual([]);
  });

  it("goes only with the whole school", async () => {
    const org = "cccccccc-0000-4000-8000-000000000999";
    const count = `select count(*)::int n from support_events where organization_id = $1`;
    const out = await scene(
      ["superuser", `insert into organizations (id, name, slug) values ($1, 'Gone', 'gone')`, [org]],
      ["superuser", `insert into support_requests (organization_id, requested_by, requester_name, requester_role, reason) values ($1,$1,'P','Owner','please')`, [org]],
      ["superuser", count, [org]],
      ["superuser", `delete from organizations where id = $1`, [org]],
      ["superuser", count, [org]],
    );
    expect(out[2]!.rows).toEqual([{ n: 1 }]);
    expect(out[3]!.code).toBeNull();
    expect(out[4]!.rows).toEqual([{ n: 0 }]);
  });
});
