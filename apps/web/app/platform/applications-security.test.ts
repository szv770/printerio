import { beforeEach, describe, expect, it, vi } from "vitest";
import { failure, fakeSupabase, ok, type FakeCall, type FakeResult } from "@/test/fake-supabase";

/**
 * D2b: applications, adding a school from one, and pause / resume. The role gate is real (lib/platform/access.ts);
 * only Supabase and the session are faked. The "one application, one school" rule itself is in the database and is
 * tested on a real one in lib/db-test/applications.db.test.ts.
 */
let role = "super_admin";
let aal = "aal2";
let respond: (call: FakeCall) => FakeResult;
let service: ReturnType<typeof fakeSupabase>;
const factor = { id: "f1", factor_type: "totp", status: "verified" };

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => service.client }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1", factors: [factor] } }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: "u1", aal } }, error: null }),
    },
  }),
}));
vi.mock("@/lib/auth/session", async (original) => {
  const real = await original<typeof import("@/lib/auth/session")>();
  return { AuthError: real.AuthError, requireSession: async () => ({ userId: "u1", email: "p@x.test", profile: { platform_role: role } }) };
});

import {
  decideApplicationAction,
  newFirstAdminInviteAction,
  saveTeamNoteAction,
  setTakingApplicationsAction,
} from "./(console)/applications/actions";
import { createOrganizationAction } from "./(console)/organizations/new/actions";
import { pauseSchoolAction, resumeSchoolAction } from "./(console)/schools/[schoolId]/pause/actions";

const APP = "11111111-2222-3333-4444-555555555555";
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const writes = () => service.calls.filter((c) => c.op !== "select");
const approve = () =>
  createOrganizationAction({}, form({ applicationId: APP, name: "Hill School", adminEmail: "A@Hill.test", timezone: "Europe/London" }));

const EVERY = ["super_admin", "developer", "secretary", "user"];
const ACTIONS: { name: string; allowed: string[]; run: () => Promise<unknown> }[] = [
  { name: "open or close applications", allowed: ["super_admin"], run: () => setTakingApplicationsAction({}, form({ taking: "yes" })) },
  { name: "decline", allowed: ["super_admin", "secretary"], run: () => decideApplicationAction({}, form({ applicationId: APP, decision: "decline" })) },
  { name: "undo a decline", allowed: ["super_admin", "secretary"], run: () => decideApplicationAction({}, form({ applicationId: APP, decision: "undo" })) },
  { name: "save the note", allowed: ["super_admin", "secretary"], run: () => saveTeamNoteAction({}, form({ applicationId: APP, note: "hello" })) },
  { name: "new invite link", allowed: ["super_admin", "secretary"], run: () => newFirstAdminInviteAction({}, form({ applicationId: APP })) },
  { name: "create a school from an application", allowed: ["super_admin", "secretary"], run: approve },
  { name: "pause", allowed: ["super_admin", "developer"], run: () => pauseSchoolAction({}, form({ schoolId: "o1" })) },
  { name: "resume", allowed: ["super_admin", "developer"], run: () => resumeSchoolAction({}, form({ schoolId: "o1" })) },
];

beforeEach(() => {
  role = "super_admin";
  aal = "aal2";
  respond = () => ok();
  service = fakeSupabase((c) => respond(c));
});

describe("who may do what", () => {
  it.each(ACTIONS)("$name: nothing without the second step", async ({ run }) => {
    aal = "aal1";
    for (role of EVERY) await expect(run()).rejects.toThrow();
    expect(service.calls).toEqual([]);
  });

  it.each(ACTIONS)("$name: only $allowed", async ({ run, allowed }) => {
    for (role of EVERY.filter((r) => !allowed.includes(r))) await expect(run()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(service.calls).toEqual([]);
    for (role of allowed) await expect(run()).resolves.toBeDefined();
  });
});

describe("the switch", () => {
  it("is saved with who and recorded", async () => {
    await setTakingApplicationsAction({}, form({ taking: "yes" }));
    expect(writes()[0]).toMatchObject({ table: "platform_settings", op: "upsert", values: { taking_applications: true, changed_by: "u1" } });
    expect(writes()[1]).toMatchObject({ table: "audit_logs", values: { action: "platform.applications_opened" } });
  });

  it("says so before the database update", async () => {
    respond = () => failure("no table", "42P01");
    expect((await setTakingApplicationsAction({}, form({ taking: "yes" }))).error).toContain("0068");
  });
});

describe("decline and undo", () => {
  it("changes only an application still in the state the button showed", async () => {
    respond = (c) => (c.op === "update" ? ok([]) : ok());
    const result = await decideApplicationAction({}, form({ applicationId: APP, decision: "decline" }));
    expect(result.error).toContain("Somebody else");
    expect(writes()[0]!.filters).toContainEqual(["eq", "status", "new"]);
    expect(writes()).toHaveLength(1);
  });

  it("records who declined, and undo only reopens a declined one", async () => {
    respond = (c) => (c.op === "update" ? ok([{ id: APP }]) : ok());
    await decideApplicationAction({}, form({ applicationId: APP, decision: "decline" }));
    expect(writes()[0]!.values).toMatchObject({ status: "declined", answered_by: "u1" });
    service = fakeSupabase((c) => respond(c));
    await decideApplicationAction({}, form({ applicationId: APP, decision: "undo" }));
    expect(writes()[0]!.values).toMatchObject({ status: "new", answered_by: null });
    expect(writes()[0]!.filters).toContainEqual(["eq", "status", "declined"]);
  });
});

describe("approving makes one school", () => {
  it("does everything in the one database call, with the typed email in lower case", async () => {
    respond = (c) => (c.op === "rpc" ? ok({ state: "created", organization_id: "o1" }) : ok());
    const result = await approve();
    expect(result.invite).toMatchObject({ email: "a@hill.test", schoolName: "Hill School", code: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      table: "create_school_from_application",
      values: { p_application_id: APP, p_timezone: "Europe/London", p_admin_email: "a@hill.test", p_actor: "u1" },
    });
  });

  it("a second click hands back the school already made, with its own invite, and writes nothing more", async () => {
    respond = (c) => {
      if (c.op === "rpc") return ok({ state: "exists", organization_id: "o1" });
      if (c.table === "school_applications") return ok({ invitation_id: "i1", school_name: "Hill School" });
      if (c.table === "organization_invitations") return ok({ code: "abc123abc123", email: "a@hill.test", uses_count: 0, max_uses: 1, expires_at: null });
      return ok();
    };
    const result = await approve();
    expect(result.success).toContain("already created");
    expect(result.invite?.code).toBe("abc123abc123");
    expect(writes().map((c) => c.table)).toEqual(["create_school_from_application"]);
  });

  it("says nothing was created when the database call fails", async () => {
    respond = () => failure("boom", "XX000");
    expect((await approve()).error).toContain("Nothing was created");
    respond = () => failure("no function", "PGRST202");
    expect((await approve()).error).toContain("0068");
  });

  it("needs a real time zone and email", async () => {
    for (const bad of [{ timezone: "Mars/Base" }, { timezone: "" }, { adminEmail: "not-an-email" }, { adminEmail: "" }]) {
      const result = await createOrganizationAction({}, form({ applicationId: APP, name: "H", adminEmail: "a@h.test", timezone: "UTC", ...bad }));
      expect(result.error).toBeTruthy();
    }
    expect(service.calls).toEqual([]);
  });
});

describe("a new invite link", () => {
  const school = (admins: number) => (c: FakeCall) => {
    if (c.table === "school_applications" && c.op === "select") return ok({ id: APP, organization_id: "o1", email: "a@hill.test" });
    if (c.table === "organization_members") return { data: null, error: null, count: admins };
    if (c.table === "organization_invitations") return ok({ id: "i2" });
    return ok();
  };

  it("is made only while the school has no admin", async () => {
    respond = school(1);
    expect((await newFirstAdminInviteAction({}, form({ applicationId: APP }))).error).toContain("already has an admin");
    expect(writes()).toEqual([]);
    respond = school(0);
    expect((await newFirstAdminInviteAction({}, form({ applicationId: APP }))).success).toBeTruthy();
    expect(writes()[0]).toMatchObject({ table: "organization_invitations", values: { email: "a@hill.test", role: "org_admin", max_uses: 1 } });
  });
});

describe("pause and resume", () => {
  it("records both, and a second pause click changes nothing", async () => {
    await pauseSchoolAction({}, form({ schoolId: "o1" }));
    expect(writes().map((c) => [c.table, c.op])).toEqual([["school_pauses", "insert"], ["audit_logs", "insert"]]);
    expect(writes()[1]!.values).toMatchObject({ action: "platform.school_paused", organization_id: "o1", actor_id: "u1" });

    respond = (c) => (c.table === "school_pauses" ? failure("duplicate", "23505") : ok());
    service = fakeSupabase((c) => respond(c));
    expect(await pauseSchoolAction({}, form({ schoolId: "o1" }))).toEqual({});
    expect(writes().filter((c) => c.table === "audit_logs")).toEqual([]);

    respond = (c) => (c.op === "delete" ? ok([{ organization_id: "o1" }]) : ok());
    service = fakeSupabase((c) => respond(c));
    await resumeSchoolAction({}, form({ schoolId: "o1" }));
    expect(writes()[0]!.filters).toContainEqual(["eq", "organization_id", "o1"]);
    expect(writes()[1]!.values).toMatchObject({ action: "platform.school_resumed" });
  });

  it("says so before the database update", async () => {
    respond = () => failure("no table", "PGRST205");
    expect((await pauseSchoolAction({}, form({ schoolId: "o1" }))).error).toContain("0068");
    expect((await resumeSchoolAction({}, form({ schoolId: "o1" }))).error).toContain("0068");
  });
});
