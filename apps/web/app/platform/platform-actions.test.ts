import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, ok } from "@/test/fake-supabase";

/**
 * What each role may DO. Without the second step everything is refused; only the Owner manages people or schools.
 * The gate itself is real (lib/platform/access.ts); only Supabase and the session are faked.
 */
let role = "super_admin";
let aal = "aal2";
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

import { createOrganizationAction } from "./(console)/organizations/new/actions";
import { addTeamMemberAction, removeTeamMemberAction } from "./(console)/super-admins/actions";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const writes = () => service.calls.filter((c) => c.op !== "select");

const ACTIONS: [string, () => Promise<unknown>][] = [
  ["create a school", () => createOrganizationAction({}, form({ name: "New School" }))],
  ["add a person", () => addTeamMemberAction({}, form({ email: "n@x.test", role: "developer" }))],
  ["remove a person", () => removeTeamMemberAction({}, form({ userId: "u2" }))],
];

beforeEach(() => {
  role = "super_admin";
  aal = "aal2";
  service = fakeSupabase(() => ok());
});

describe("platform actions", () => {
  it.each(ACTIONS)("%s: refused without the second step, whatever the role", async (_n, run) => {
    aal = "aal1";
    for (role of ["super_admin", "developer", "secretary", "user"]) await expect(run()).rejects.toThrow();
    expect(service.calls).toEqual([]);
  });

  it.each(ACTIONS.slice(1))("%s: refused to a developer, a secretary and an ordinary user", async (_n, run) => {
    for (role of ["developer", "secretary", "user"]) await expect(run()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(service.calls).toEqual([]);
  });

  it("adding a school is refused to a developer and an ordinary user; a secretary may", async () => {
    for (role of ["developer", "user"]) await expect(ACTIONS[0]![1]()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(service.calls).toEqual([]);
    role = "secretary";
    service = fakeSupabase((c) => (c.table === "organizations" ? ok({ id: "o1", name: "New School" }) : ok()));
    expect((await createOrganizationAction({}, form({ name: "New School" }))).success).toContain("New School");
  });

  it("the Owner creates a school without becoming a member of it", async () => {
    service = fakeSupabase((c) => (c.table === "organizations" ? ok({ id: "o1", name: "New School" }) : ok()));
    const result = await createOrganizationAction({}, form({ name: "New School" }));
    expect(result.success).toContain("New School");
    expect(writes().map((c) => c.table)).toEqual(["organizations", "organization_settings", "audit_logs"]);
  });

  it("the Owner adds a developer; nobody already on the team is changed that way", async () => {
    service = fakeSupabase((c) => (c.table === "profiles" && c.op === "select" ? ok([{ id: "u2", email: "n@x.test", platform_role: "user" }]) : ok()));
    expect((await addTeamMemberAction({}, form({ email: "n@x.test", role: "developer" }))).success).toContain("Developer");
    expect(writes()[0]).toMatchObject({ table: "profiles", values: { platform_role: "developer" } });

    service = fakeSupabase((c) => (c.table === "profiles" && c.op === "select" ? ok([{ id: "u2", email: "n@x.test", platform_role: "super_admin" }]) : ok()));
    expect((await addTeamMemberAction({}, form({ email: "n@x.test", role: "secretary" }))).error).toContain("already");
    expect(writes()).toEqual([]);
  });

  it("refuses a role that does not exist", async () => {
    expect((await addTeamMemberAction({}, form({ email: "n@x.test", role: "user" }))).error).toBeTruthy();
    expect(service.calls).toEqual([]);
  });

  it("the Owner cannot remove themselves or the last Owner", async () => {
    service = fakeSupabase((c) => (c.op === "select" ? ok([{ id: "u1", email: "p@x.test", platform_role: "super_admin" }]) : ok()));
    expect((await removeTeamMemberAction({}, form({ userId: "u1" }))).error).toBeTruthy();
    service = fakeSupabase((c) => (c.op === "select" ? ok([{ id: "u2", email: "o@x.test", platform_role: "super_admin" }]) : ok()));
    expect((await removeTeamMemberAction({}, form({ userId: "u2" }))).error).toMatch(/last/i);
    expect(writes()).toEqual([]);
  });
});
