import { beforeEach, describe, expect, it, vi } from "vitest";
import { failure, fakeSupabase, ok } from "@/test/fake-supabase";

/** "I'm on it": the real gate, only Supabase and the session faked. */
const SCHOOL = "11111111-1111-4111-8111-111111111111";
const PROBLEM = "44444444-4444-4444-8444-444444444444";

let role = "developer";
let grant: object | null;
let lookEnabled: boolean | null;
let open: { kind: string; taken_at: string | null } | null;
let recordFails = false;
let wins = true;
let service: ReturnType<typeof fakeSupabase>;
const factor = { id: "f1", factor_type: "totp", status: "verified" };

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => service.client }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u1", factors: [factor] } }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: "u1", aal: "aal2" } }, error: null }),
    },
  }),
}));
vi.mock("@/lib/auth/session", async (original) => {
  const real = await original<typeof import("@/lib/auth/session")>();
  return {
    AuthError: real.AuthError,
    requireSession: async () => ({ userId: "u1", email: "p@x.test", profile: { platform_role: role, display_name: "Pat" } }),
  };
});

import { takeWarningAction } from "./(console)/schools/[schoolId]/support/warnings/actions";

beforeEach(() => {
  role = "developer";
  grant = { id: null, level: "look", expires_at: null };
  lookEnabled = null;
  open = { kind: "server_offline", taken_at: null };
  recordFails = false;
  wins = true;
  service = fakeSupabase((c) => {
    if (c.table === "support_live_grant") return ok(grant ? [grant] : []);
    if (c.table === "support_settings") return ok(lookEnabled === null ? null : { look_enabled: lookEnabled });
    if (c.table === "support_events") return recordFails ? failure() : ok();
    if (c.table === "health_problems") return c.op === "update" ? ok(wins ? [{ id: PROBLEM }] : []) : ok(open);
    return ok();
  });
});

const writes = () => service.calls.filter((c) => c.op === "insert" || c.op === "update");

describe("I'm on it", () => {
  it("writes the school's record first, then only taken_at and taken_by of an open team problem", async () => {
    expect(await takeWarningAction(SCHOOL, PROBLEM)).toHaveProperty("success");
    const [record, update] = writes();
    expect(record).toMatchObject({ table: "support_events", values: { organization_id: SCHOOL, kind: "view", needs: "look" } });
    expect((record!.values as { what: string }).what).toBe(`Pressed "I'm on it" on an early warning: print server offline`);
    expect(Object.keys(update!.values as object).sort()).toEqual(["taken_at", "taken_by"]);
    expect(update!.filters).toEqual(
      expect.arrayContaining([["eq", "organization_id", SCHOOL], ["eq", "audience", "team"], ["is", "solved_at", null], ["is", "taken_at", null]]),
    );
  });

  it.each([
    ["a Secretary", () => (role = "secretary")],
    ["no access", () => (grant = null)],
    ["a 24-hour grant with Look only off", () => ((grant = { id: "g", level: "full", expires_at: null }), (lookEnabled = false))],
    ["a problem that is solved, for the school, or another school's", () => (open = null)],
    ["somebody already on it", () => (open = { kind: "printer", taken_at: "2026-01-01T00:00:00Z" })],
  ])("does nothing for %s", async (_name, arrange) => {
    arrange();
    expect(await takeWarningAction(SCHOOL, PROBLEM)).toHaveProperty("error");
    expect(writes()).toEqual([]);
  });

  it("no record, no change; and the second of two presses is told so", async () => {
    recordFails = true;
    expect(await takeWarningAction(SCHOOL, PROBLEM)).toHaveProperty("error");
    expect(writes().filter((c) => c.op === "update")).toEqual([]);
    recordFails = false;
    wins = false;
    expect(await takeWarningAction(SCHOOL, PROBLEM)).toEqual({ error: "Somebody is already on it." });
  });
});
