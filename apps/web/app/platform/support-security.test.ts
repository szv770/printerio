import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, ok } from "@/test/fake-supabase";

/**
 * Who gets through support access, and what they reach. The gate is real (lib/platform/support-access.ts and
 * access.ts); only Supabase, the session and the file store are faked. "Expired" and "stopped" are decided by the
 * database function the gate asks (support_live_grant, tested against the real schema in
 * lib/db-test/tenant-isolation/support.db.test.ts): here they are "the function returns nothing".
 */
const SCHOOL = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const JOB = "33333333-3333-4333-8333-333333333333";

let role = "developer";
let aal = "aal2";
let level: string | null = "full";
let recordFails = false;
let service: ReturnType<typeof fakeSupabase>;
const signed = vi.fn(async (_path: string) => ({ data: { signedUrl: "https://files.example/signed" }, error: null }));
const factor = { id: "f1", factor_type: "totp", status: "verified" };

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/files/store", () => ({ fileBucket: () => ({ createSignedUrl: signed }) }));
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
  return {
    AuthError: real.AuthError,
    requireSession: async () => ({ userId: "u1", email: "p@x.test", profile: { platform_role: role, display_name: "Pat" } }),
  };
});

import { checkSupport } from "@/lib/platform/support-access";
import { loadSupportPeople } from "@/lib/platform/support-data";
import { GET } from "./(console)/schools/[schoolId]/support/file/[jobId]/route";
import * as actions from "./(console)/schools/[schoolId]/support/actions";
import { requestAccessAction } from "./(console)/schools/[schoolId]/request/actions";

const form = (o: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const FULL_FORM = {
  name: "X", printerId: "p1", printerProfileId: "q1", agentId: "a1", confirm: "yes", button: "refresh", setting: "timezone", timezone: "Europe/London",
};
const writes = () => service.calls.filter((c) => c.op !== "select" && !(c.op === "rpc" && c.table === "support_live_grant"));
const records = () => service.calls.filter((c) => c.table === "support_events").map((c) => c.values as { kind: string; what: string });
const open = (school = SCHOOL, job = JOB) => GET(new Request("http://x.test"), { params: Promise.resolve({ schoolId: school, jobId: job }) });

beforeEach(() => {
  role = "developer";
  aal = "aal2";
  level = "full";
  recordFails = false;
  signed.mockClear();
  service = fakeSupabase((c) => {
    if (c.table === "support_live_grant") {
      const asked = (c.values as { p_organization_id: string }).p_organization_id;
      return ok(level && asked === SCHOOL ? [{ id: "g1", level, expires_at: "2099-01-01T00:00:00Z" }] : []);
    }
    if (c.table === "support_events") return recordFails ? { data: null, error: { message: "no" } } : ok();
    if (c.table === "print_jobs") {
      const mine = c.filters.some(([, col, v]) => col === "organization_id" && v === SCHOOL);
      return ok(mine ? { original_file_name: "Exam.pdf", original_file_path: "s/u/Exam.pdf", derived_file_path: null, files_purged_at: null } : null);
    }
    return ok(null);
  });
});

const ACTIONS = Object.entries(actions) as [string, (s: string, p: object, f: FormData) => Promise<{ error?: string }>][];

async function refusedEverywhere(school: string) {
  expect(ACTIONS.length).toBeGreaterThanOrEqual(12);
  for (const [name, action] of ACTIONS) expect((await action(school, {}, form(FULL_FORM))).error, name).toBeTruthy();
  expect((await open(school)).status).toBe(403);
  expect(writes()).toEqual([]);
  expect(signed).not.toHaveBeenCalled();
}

describe("checkSupport", () => {
  it("lets the Owner and a Developer in up to the level the school chose", async () => {
    for (role of ["super_admin", "developer"]) {
      level = "fix";
      expect((await checkSupport(SCHOOL, "look")).ok).toBe(true);
      expect((await checkSupport(SCHOOL, "fix")).ok).toBe(true);
      expect(await checkSupport(SCHOOL, "full")).toEqual({ ok: false, reason: "level" });
    }
  });

  it("asks the database again every time", async () => {
    expect((await checkSupport(SCHOOL, "full")).ok).toBe(true);
    level = null;
    expect(await checkSupport(SCHOOL, "look")).toEqual({ ok: false, reason: "none" });
  });

  it("refuses a level it does not know, and a school id that is not one", async () => {
    level = "everything";
    expect((await checkSupport(SCHOOL, "look")).ok).toBe(false);
    expect(await checkSupport("' or 1=1", "look")).toEqual({ ok: false, reason: "none" });
  });

  it("says so when the database lacks the migration", async () => {
    service = fakeSupabase(() => ({ data: null, error: { message: "no function", code: "PGRST202" } as never }));
    expect(await checkSupport(SCHOOL, "look")).toEqual({ ok: false, reason: "needs-update" });
  });
});

describe("refusals, for every action and the document route", () => {
  it("an expired or stopped grant", async () => {
    level = null;
    await refusedEverywhere(SCHOOL);
  });

  it("another school's id", async () => {
    await refusedEverywhere(OTHER);
  });

  it("a Secretary", async () => {
    role = "secretary";
    await refusedEverywhere(SCHOOL);
  });

  it("Look only cannot change anything", async () => {
    level = "look";
    await refusedEverywhere(SCHOOL);
  });

  it("Fix printing cannot open a document or load people", async () => {
    level = "fix";
    expect((await open()).status).toBe(403);
    const gate = await checkSupport(SCHOOL, "look");
    service.calls.length = 0;
    expect(gate.ok && (await loadSupportPeople(gate.access))).toBe(null);
    expect(service.calls).toEqual([]);
  });

  it("an ordinary admin, and a team member without the second step", async () => {
    for (const [r, a] of [["user", "aal2"], ["developer", "aal1"]] as const) {
      role = r;
      aal = a;
      for (const [name, action] of ACTIONS) await expect(action(SCHOOL, {}, form(FULL_FORM)), name).rejects.toThrow();
      await expect(requestAccessAction(SCHOOL, {}, form({ reason: "please" }))).rejects.toThrow();
      expect((await open()).status).toBe(404);
    }
    expect(service.calls).toEqual([]);
  });

  it("an id that belongs to another school, even with a grant", async () => {
    for (const [name, action] of ACTIONS.filter(([n]) => !["addPrinterAction", "saveSettingAction"].includes(n))) {
      expect((await action(SCHOOL, {}, form(FULL_FORM))).error, name).toBeTruthy();
    }
    expect(writes()).toEqual([]);
  });
});

describe("no record, no action", () => {
  it("changes nothing", async () => {
    recordFails = true;
    const result = await actions.addPrinterAction(SCHOOL, {}, form({ name: "Hall" }));
    expect(result.error).toContain("record");
    expect(writes().map((c) => c.table)).toEqual(["support_events"]);
  });

  it("opens no document", async () => {
    recordFails = true;
    expect((await open()).status).toBe(503);
    expect(signed).not.toHaveBeenCalled();
  });

  it("records a change before making it, in this school", async () => {
    expect((await actions.addPrinterAction(SCHOOL, {}, form({ name: "Hall", organization_id: OTHER }))).success).toBeTruthy();
    expect(writes().map((c) => c.table)).toEqual(["support_events", "printers"]);
    expect(records()[0]).toMatchObject({ kind: "change", what: 'Added the printer "Hall"', organization_id: SCHOOL });
    expect(writes()[1]!.values).toMatchObject({ organization_id: SCHOOL });
  });

  it("opens a document at Full help, records its name, and only this school's", async () => {
    const response = await open();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://files.example/signed");
    expect(records()).toEqual([expect.objectContaining({ kind: "document", what: 'Opened the document "Exam.pdf"' })]);
  });
});

describe("Look only by default (no 24-hour grant)", () => {
  it("looks, records it with no grant, and changes nothing", async () => {
    service = fakeSupabase((c) => (c.table === "support_live_grant" ? ok([{ id: null, level: "look", expires_at: null }]) : ok(null)));
    const gate = await checkSupport(SCHOOL, "look");
    expect(gate).toMatchObject({ ok: true, access: { grantId: null, level: "look", expiresAt: null } });
    for (const [name, action] of ACTIONS) expect((await action(SCHOOL, {}, form(FULL_FORM))).error, name).toBeTruthy();
    expect((await open()).status).toBe(403);
    expect(writes()).toEqual([]);
  });
});

describe("asking for access", () => {
  it("gives nothing: it only writes a request", async () => {
    level = null;
    expect((await requestAccessAction(SCHOOL, {}, form({ reason: "Printer stuck" }))).success).toBeTruthy();
    expect(writes().map((c) => [c.table, c.op])).toEqual([["support_requests", "insert"]]);
  });

  it("asks for a level, fix unless said otherwise, and refuses a made-up one", async () => {
    level = "look";
    await requestAccessAction(SCHOOL, {}, form({ reason: "Printer stuck" }));
    await requestAccessAction(SCHOOL, {}, form({ reason: "Printer stuck", level: "full" }));
    expect(writes().map((c) => (c.values as { level: string }).level)).toEqual(["fix", "full"]);
    expect((await requestAccessAction(SCHOOL, {}, form({ reason: "Printer stuck", level: "everything" }))).error).toBeTruthy();
    expect(writes()).toHaveLength(2);
  });

  it("is refused to a Secretary", async () => {
    role = "secretary";
    await expect(requestAccessAction(SCHOOL, {}, form({ reason: "please" }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(service.calls).toEqual([]);
  });
});
