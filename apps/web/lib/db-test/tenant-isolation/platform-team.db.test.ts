import { describe, it, expect, beforeAll } from "vitest";
import { ACTORS, IDS, NOMEMBER, SERVICE, createFixture, type Actor, type Fixture, type Outcome } from "./fixture";

/**
 * Part 3 of the isolation tests: the platform dashboard (migration 0066). The database side only; the second sign-in
 * step and what each role may do in the website are in lib/platform/access.test.ts and app/platform/platform-guard.test.ts.
 */

let fx: Fixture;
const ROLES = ["super_admin", "developer", "secretary"] as const;
/** One signed-in person with no school per platform role. */
const staffId = (i: number) => `dddddddd-0000-4000-8000-00000000000${i + 1}`;
const staff: Actor[] = ROLES.map((_, i) => ({ name: "nomember", role: "authenticated", userId: staffId(i), school: null, roleKey: null, rank: 0 }));

beforeAll(async () => {
  fx = await createFixture();
  for (const [i, role] of ROLES.entries()) {
    await fx.admin(`insert into auth.users (id, email) values ($1, $2)`, [staffId(i), `${role}@platform.test`]);
    // The first platform person is set by hand in the database: these are the statements in docs/deployment.md.
    await fx.pg.exec(`begin; select set_config('request.jwt.claim.role', 'service_role', true);
      update public.profiles set platform_role = '${role}' where id = '${staffId(i)}'; commit;`);
  }
}, 120_000);

const refused = (o: Outcome) => !o.ok || (o.affected === 0 && o.rows.length === 0);

describe("platform roles (0066)", () => {
  it("the three roles can be stored; anything else cannot", async () => {
    const rows = await fx.admin<{ platform_role: string }>(`select platform_role from profiles where id::text like 'dddddddd%' order by id`);
    expect(rows.map((r) => r.platform_role)).toEqual([...ROLES]);
    await expect(fx.admin(`update profiles set platform_role = 'root' where id = $1`, [staffId(0)])).rejects.toThrow();
  });

  it("nobody can give themselves, or anyone else, a role through the API", async () => {
    const callers = [...ACTORS, ...staff];
    for (const actor of callers) {
      for (const role of ROLES) {
        for (const target of [actor.userId ?? NOMEMBER, IDS.B.users.admin, NOMEMBER]) {
          if (staff.includes(actor) && target === actor.userId && role === ROLES[staff.indexOf(actor)]) continue; // no change
          const o = await fx.run(actor, `update profiles set platform_role = $1 where id = $2 returning id`, [role, target]);
          expect(refused(o), `${actor.name}/${actor.userId} -> ${role} on ${target}`).toBe(true);
        }
      }
    }
  });

  it("a platform person cannot take their own role away through the API either", async () => {
    for (const actor of staff) {
      const o = await fx.run(actor, `update profiles set platform_role = 'user' where id = $1 returning id`, [actor.userId]);
      expect(o.ok).toBe(false);
    }
  });

  it("a profile row cannot be inserted with a role: not through the API, and not even by code that skips row security", async () => {
    for (const role of ROLES) {
      const id = `eeeeeeee-0000-4000-8000-00000000000${ROLES.indexOf(role) + 1}`;
      const pre = [{ sql: `insert into auth.users (id, email) values ($1, $2)`, params: [id, `x-${role}@x.test`] }, { sql: `delete from profiles where id = $1`, params: [id] }];
      const actor: Actor = { ...staff[0]!, userId: id };
      const o = await fx.run(actor, `insert into profiles (id, email, platform_role) values ($1, $2, $3)`, [id, `x-${role}@x.test`, role], { pre });
      expect(o.ok, role).toBe(false);
      // The trigger itself, without row level security in the way:
    }
    await expect(
      fx.pg.exec(`begin; insert into auth.users (id, email) values ('eeeeeeee-0000-4000-8000-000000000009', 'y@x.test');
        delete from public.profiles where id = 'eeeeeeee-0000-4000-8000-000000000009';
        insert into public.profiles (id, email, platform_role) values ('eeeeeeee-0000-4000-8000-000000000009', 'y@x.test', 'developer'); commit;`),
    ).rejects.toThrow(/service-role/);
    await fx.pg.exec("rollback");
  });

  it("a school's admin, approver and member cannot call the dashboard functions; no platform role changes that", async () => {
    for (const actor of [...ACTORS, ...staff]) {
      for (const sql of [`select * from public.platform_school_overview()`, `select public.platform_school_detail('${IDS.B.org}')`]) {
        const o = await fx.run(actor, sql);
        expect(o.ok ? "allowed" : o.code, `${actor.name}: ${sql}`).toBe("42501");
      }
    }
  });

  it("developer and secretary get no extra rows in the database: not schools, not the platform log", async () => {
    await fx.admin(`insert into audit_logs (organization_id, actor_id, action) values (null, $1, 'platform.school_viewed')`, [staffId(0)]);
    for (const actor of staff.slice(1)) {
      for (const table of ["organizations", "agents", "printers", "print_jobs", "organization_members"]) {
        const o = await fx.run(actor, `select 1 from ${table}`);
        expect(o.ok && o.rows.length, `${table}`).toBe(0);
      }
      const log = await fx.run(actor, `select 1 from audit_logs where action = 'platform.school_viewed'`);
      expect(log.ok && log.rows.length).toBe(0);
    }
  });

  it("a school admin neither sees the dashboard's view records nor can write one into the platform log", async () => {
    await fx.admin(`insert into audit_logs (organization_id, actor_id, action, target_type, target_id) values (null, $1, 'platform.school_viewed', 'organization', $2)`, [staffId(0), IDS.A.org]);
    const admin = ACTORS.find((a) => a.name === "a_admin")!;
    const seen = await fx.run(admin, `select action from audit_logs where action like 'platform.%'`);
    expect(seen.ok && seen.rows.length).toBe(0);
    const forged = await fx.run(admin, `insert into audit_logs (organization_id, actor_id, action) values (null, $1, 'platform.school_viewed')`, [admin.userId]);
    expect(forged.ok).toBe(false);
  });

  it("the functions count in the database and name no document or person", async () => {
    await fx.admin(`update print_jobs set original_file_name = 'Secret Report Card.pdf', status = 'approved', updated_at = now() where organization_id = $1`, [IDS.A.org]).catch(() => undefined);
    const overview = await fx.run(SERVICE, `select * from public.platform_school_overview()`);
    const detail = await fx.run(SERVICE, `select public.platform_school_detail($1) as d`, [IDS.A.org]);
    expect(overview.ok && overview.rows.length).toBe(2);
    expect(detail.ok).toBe(true);
    const text = JSON.stringify([overview, detail]);
    for (const secret of ["Report Card", ".pdf", "@school-", "original_file", "job_number", "created_by", "hostname", "device_secret"]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("an unknown school gives nothing", async () => {
    const o = await fx.run(SERVICE, `select public.platform_school_detail($1) as d`, [NOMEMBER]);
    expect(o.ok && o.rows[0]!.d).toBeNull();
  });
});
