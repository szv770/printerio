import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(public readonly to: string) {
    super(`redirect:${to}`);
  }
}
vi.mock("next/navigation", () => ({ redirect: (to: string): never => { throw new RedirectSignal(to); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let allowed = true;
const SESSION = { userId: "admin-1", email: "a@x.org", profile: { display_name: "Admin" }, membership: { organization_id: "org1", role: "org_admin" } };
vi.mock("@/lib/auth/session", () => ({
  requireOrgRole: async () => {
    if (!allowed) throw new Error("FORBIDDEN");
    return SESSION;
  },
}));
vi.mock("@/lib/pdf/test-print", () => ({ createTestPrintPdf: async () => new Uint8Array([1, 2, 3]) }));
vi.mock("@/lib/pdf/preflight", () => ({ preflightPdf: async () => ({ ok: true, pageCount: 1, fileSizeBytes: 3 }) }));
vi.mock("@/lib/remote-commands", () => ({ issueRemoteCommand: vi.fn() }));

const profile = { id: "p1", label: "Office", agent_id: "ag1", declared_paper_sizes: ["letter"], windows_queue_name: "Q", raw_host: null, raw_port: null, pricing: null, printers: { id: "pr1", name: "Kyocera", organization_id: "org1" } };
let profileRow: unknown;
const memberWrites: string[] = [];
const memberRpcs: string[] = [];
const serviceRpcs: Array<{ name: string; args: unknown }> = [];
let serviceRateResult: { data: boolean | null; error: { message: string } | null } = { data: true, error: null };
const member = {
  rpc: async (name: string) => (memberRpcs.push(name), { data: true, error: null }),
  from(table: string) {
    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: table === "printer_profiles" ? profileRow : table === "organizations" ? { name: "Org" } : null, error: null }),
      insert: async () => (memberWrites.push(`insert:${table}`), { error: null }),
    };
    return q;
  },
  storage: { from: () => ({ upload: async () => (memberWrites.push("upload"), { error: { message: "denied" } }) }) },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => member }));

const serviceOps: string[] = [];
let pauseRow: { organization_id: string } | null = null;
let insertedJob: Record<string, unknown> | null = null;
const service = {
  rpc: async (name: string, args: unknown) => (serviceRpcs.push({ name, args }), serviceRateResult),
  from(table: string) {
    // The school's pause (0068): a row when paused.
    if (table === "school_pauses") {
      const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: pauseRow, error: null }) };
      return q;
    }
    return {
      insert: async (v: Record<string, unknown>) => {
        serviceOps.push(`insert:${table}`);
        if (table === "print_jobs") insertedJob = v;
        return { error: null };
      },
    };
  },
  storage: { from: () => ({ upload: async (path: string) => (serviceOps.push(`upload:${path}`), { error: null }), remove: async () => ({ error: null }) }) },
};
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => service }));
// Files now live in the print server's file store (lib/files/store.ts), never in a Supabase bucket: route it onto the
// service fake so the upload is still recorded (and the member client still never sees one).
vi.mock("@/lib/files/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/files/store")>()),
  fileBucket: () => service.storage.from(),
}));

import { sendTestPrintAction } from "./actions";

const fd = () => {
  const f = new FormData();
  f.set("printerProfileId", "p1");
  f.set("status", "completed");
  f.set("created_by", "other");
  return f;
};

beforeEach(() => {
  allowed = true;
  pauseRow = null;
  profileRow = profile;
  memberWrites.length = 0;
  serviceOps.length = 0;
  insertedJob = null;
  memberRpcs.length = 0;
  serviceRpcs.length = 0;
  serviceRateResult = { data: true, error: null };
});

describe("sendTestPrintAction", () => {
  it("uploads and inserts the job with the service role only, taking created_by/org from the session", async () => {
    await expect(sendTestPrintAction({}, fd())).rejects.toBeInstanceOf(RedirectSignal);
    // only the audit-log line stays on the admin's own client; nothing about the job itself
    expect(memberWrites.filter((w) => w !== "insert:audit_logs")).toEqual([]);
    expect(serviceOps.some((o) => o.startsWith("upload:org/org1/jobs/"))).toBe(true);
    expect(serviceOps).toContain("insert:print_jobs");
    expect(serviceOps).toContain("insert:print_job_events");
    expect(insertedJob).toMatchObject({ organization_id: "org1", created_by: "admin-1", status: "approved", is_test_print: true });
  });

  it("refuses a profile outside the caller's organization and writes nothing", async () => {
    profileRow = { ...profile, printers: { ...profile.printers, organization_id: "org2" } };
    expect(await sendTestPrintAction({}, fd())).toMatchObject({ error: expect.stringMatching(/isn't in your organization/i) });
    expect(serviceOps).toEqual([]);
  });

  it("sends nothing while the school is paused", async () => {
    pauseRow = { organization_id: "org1" };
    expect(await sendTestPrintAction({}, fd())).toMatchObject({ error: expect.stringMatching(/paused/i) });
    expect(serviceOps).toEqual([]);
  });

  it("is org_admin only", async () => {
    allowed = false;
    await expect(sendTestPrintAction({}, fd())).rejects.toThrow("FORBIDDEN");
    expect(serviceOps).toEqual([]);
  });
});

describe("sendTestPrintAction rate limit (security review F3)", () => {
  it("calls check_rate_limit through the service-role client with the caller's own key, not through the member client", async () => {
    await expect(sendTestPrintAction({}, fd())).rejects.toBeInstanceOf(RedirectSignal);
    expect(memberRpcs).toEqual([]);
    expect(serviceRpcs).toEqual([{ name: "check_rate_limit", args: { p_key: "test_print:admin-1", p_max_count: 10, p_window_seconds: 300 } }]);
  });

  it("blocks when over the limit and fails open when the limiter errors", async () => {
    serviceRateResult = { data: false, error: null };
    expect(await sendTestPrintAction({}, fd())).toMatchObject({ error: expect.stringMatching(/lot of test prints/i) });
    expect(serviceOps).toEqual([]);
    serviceRateResult = { data: null, error: { message: "permission denied" } };
    await expect(sendTestPrintAction({}, fd())).rejects.toBeInstanceOf(RedirectSignal);
  });
});
