import { beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "./harness";
import { isMissingTable } from "@/lib/school-pause";

/** 0068 on the real migrations: one application makes at most one school, all or nothing, and only the server. */
let db: Db;
const ACTOR = "aaaaaaaa-0000-0000-0000-000000000001";

const apply = async (school: string) =>
  (
    await db.as<{ id: string }>(
      "service_role",
      null,
      `insert into school_applications (school_name, contact_name, email, people_estimate, printers_estimate)
       values ($1, 'Sam', 'sam@hill.test', 40, 2) returning id`,
      [school],
    )
  )[0]!.id;

const approve = async (application: string, slug: string, code: string, timezone = "Europe/London") =>
  (
    await db.as<{ r: { state: string; organization_id?: string } }>(
      "service_role",
      null,
      `select create_school_from_application($1, 'Hill School', $2, '{}', $3, 'sam@hill.test', $4, now() + interval '30 days', $5) as r`,
      [application, slug, timezone, code, ACTOR],
    )
  )[0]!.r;

const counts = async () =>
  (
    await db.admin<{ o: number; s: number; i: number; a: number; m: number }>(
      `select (select count(*)::int from organizations) o, (select count(*)::int from organization_settings) s,
              (select count(*)::int from organization_invitations) i, (select count(*)::int from audit_logs) a,
              (select count(*)::int from organization_members) m`,
    )
  )[0]!;

beforeAll(async () => {
  db = await createDb();
  await db.admin(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'owner@x.test', now())`, [ACTOR]);
  await db.admin(`insert into profiles (id, email) values ($1, 'owner@x.test') on conflict (id) do nothing`, [ACTOR]);
}, 60_000);

describe("create_school_from_application", () => {
  it("makes the school, its settings, the invite and the record, and marks the application approved", async () => {
    const id = await apply("Hill");
    const result = await approve(id, "hill", "code00000001");
    expect(result.state).toBe("created");
    expect(await counts()).toEqual({ o: 1, s: 1, i: 1, a: 2, m: 0 });
    const [app] = await db.admin<{ status: string; answered_by: string; organization_id: string; invitation_id: string }>(
      `select * from school_applications where id = $1`,
      [id],
    );
    expect(app).toMatchObject({ status: "approved", answered_by: ACTOR, organization_id: result.organization_id });
    const [invite] = await db.admin(`select code, email, role, max_uses, organization_id from organization_invitations where id = $1`, [app!.invitation_id]);
    expect(invite).toMatchObject({ code: "code00000001", email: "sam@hill.test", role: "org_admin", max_uses: 1, organization_id: result.organization_id });
    const [settings] = await db.admin(`select timezone from organization_settings`);
    expect(settings).toEqual({ timezone: "Europe/London" });

    // Again: the same school back, nothing new.
    expect(await approve(id, "hill-2", "code00000002")).toEqual({ state: "exists", organization_id: result.organization_id });
    expect(await counts()).toEqual({ o: 1, s: 1, i: 1, a: 2, m: 0 });
  });

  it("undoes all of it when any step fails, and can then be tried again", async () => {
    const id = await apply("Valley");
    const before = await counts();
    // The short name is taken; then an invite code that is taken (a later step, after the school row).
    await expect(approve(id, "hill", "code00000003")).rejects.toThrow(/duplicate key/);
    await expect(approve(id, "valley", "code00000001")).rejects.toThrow(/duplicate key/);
    expect(await counts()).toEqual(before);
    expect((await db.admin(`select status from school_applications where id = $1`, [id]))[0]).toEqual({ status: "new" });
    expect((await approve(id, "valley", "code00000003")).state).toBe("created");
  });

  it("refuses a declined or unknown application, and one whose school was removed", async () => {
    const id = await apply("Creek");
    await db.admin(`update school_applications set status = 'declined' where id = $1`, [id]);
    const before = await counts();
    expect((await approve(id, "creek", "code00000004")).state).toBe("declined");
    expect((await approve("00000000-0000-0000-0000-000000000009", "x", "code00000005")).state).toBe("not_found");
    await db.admin(`update school_applications set status = 'approved' where id = $1`, [id]);
    expect((await approve(id, "creek", "code00000006")).state).toBe("gone");
    expect(await counts()).toEqual(before);
  });

  it("is the server's alone, and so are the three tables", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      await expect(db.as(role, ACTOR, `select create_school_from_application(gen_random_uuid(), 'a', 'a', '{}', 'UTC', 'a@b.cd', 'c', now(), $1)`, [ACTOR])).rejects.toThrow(/permission denied/);
      for (const table of ["school_applications", "platform_settings", "school_pauses"]) {
        await expect(db.as(role, ACTOR, `select * from ${table}`)).rejects.toThrow(/permission denied/);
      }
    }
  });

  it("starts with applications off, can be run again, and before it the pause table is 'missing', not broken", async () => {
    expect(await db.admin(`select taking_applications from platform_settings`)).toEqual([{ taking_applications: false }]);
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    await db.pg.exec(readFileSync(path.resolve(__dirname, "../../../../supabase/migrations/0068_school_applications_and_pause.sql"), "utf8"));
    expect(await db.admin(`select count(*)::int as n from platform_settings`)).toEqual([{ n: 1 }]);

    const old = await createDb({ upTo: "0067_support_access.sql" });
    const error = await old.as("service_role", null, `select organization_id from school_pauses`).then(
      () => null,
      (e: { code?: string }) => e,
    );
    expect(isMissingTable(error)).toBe(true);
  }, 60_000); // builds a second database from all the migrations
});
