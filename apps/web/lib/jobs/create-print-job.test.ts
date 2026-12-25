import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The first job in this file loads pdfjs (the text safeguard), which takes seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });
import { PDFDocument } from "pdf-lib";
import { readStamp } from "@/test/read-stamp";
import { findActiveContent } from "@/lib/pdf/active-content";
import { makeHebrewPdf } from "@/test/hebrew-fixtures";
import { fakeSupabase, failure, ok, type FakeCall, type FakeResult } from "@/test/fake-supabase";

const evaluateJobPolicy = vi.fn();
vi.mock("@/lib/policy/build-facts", () => ({ evaluateJobPolicy: (...a: unknown[]) => evaluateJobPolicy(...a) }));

// Lets one test make the stamp step hand back poisoned bytes; every other test gets the real stamp.
let stampOverride: (() => Uint8Array) | null = null;
vi.mock("@/lib/pdf/stamp", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/pdf/stamp")>();
  return {
    ...real,
    stampFirstPage: (...a: Parameters<typeof real.stampFirstPage>) => (stampOverride ? Promise.resolve(stampOverride()) : real.stampFirstPage(...a)),
    stampBacks: (...a: Parameters<typeof real.stampBacks>) => (stampOverride ? Promise.resolve({ bytes: stampOverride(), pagesAdded: 0 }) : real.stampBacks(...a)),
  };
});

// The pipeline's own tests do not need pdfjs (content analysis has its own tests): no analysis = pages stay whole.
vi.mock("@/lib/pdf/content-analysis", () => ({ analyzePdfContent: async () => null }));

import { TEXT_CHANGED_MESSAGE } from "@/lib/pdf/text-fidelity";
import { PICTURE_COPY_MAX_PAGES, TYPE3_HELD_MESSAGE } from "@/lib/pdf/type3-fonts";
import { createPrintJob, type JobOptions, type JobSession } from "./create-print-job";
import { pipelineSettingsFromJob } from "./print-again";
// Files now live in the print server's file store (lib/files/store.ts); its calls are routed onto the current fake,
// which records them as "storage:<bucket>" exactly as it did for Supabase Storage.
vi.mock("@/lib/files/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/files/store")>()),
  fileBucket: (bucket: string) => (fake.client as unknown as { storage: { from(b: string): unknown } }).storage.from(bucket),
}));


const ORG = "org-1";
const USER = "user-1";
const session: JobSession = { userId: USER, membership: { organization_id: ORG, role: "staff", department: null } };

const profileRow = (over: Record<string, unknown> = {}) => ({
  id: "profile-1",
  output_mode: "raw",
  booklet_binding_side: "left",
  raw_staple_position: "top-left",
  declared_capabilities: { duplex: true, staple: true, booklet: true },
  declared_paper_sizes: ["letter"],
  pricing: null,
  printers: { id: "printer-1", organization_id: ORG },
  ...over,
});

const baseOpts = (over: Partial<JobOptions> = {}): JobOptions => ({
  printerProfileId: "profile-1",
  choices: { sides: "one", staple: "none", booklet: "none", copies: 1, pageRange: "" },
  colorMode: "bw",
  paperSize: "letter",
  punch: false,
  confirmBookletPadding: false,
  ...over,
});

let pdf3: Uint8Array;
beforeAll(async () => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) doc.addPage([612, 792]);
  pdf3 = await doc.save();
});

let respond: (call: FakeCall) => FakeResult;
let fake: ReturnType<typeof fakeSupabase>;
function defaults(over: Partial<{ profile: unknown; usage: boolean; rate: boolean; insert: FakeResult; upload: FakeResult }> = {}) {
  return (call: FakeCall): FakeResult => {
    if (call.op === "rpc" && call.table === "check_rate_limit") return ok(over.rate ?? true);
    if (call.op === "rpc" && call.table === "adjust_monthly_usage") return ok(over.usage ?? true);
    if (call.table === "printer_profiles") return ok("profile" in over ? over.profile : profileRow());
    if (call.table === "organization_settings") return ok({ max_upload_size_bytes: 52428800, quota_basis: "physical_sheets", job_approval_expiry_hours: 72, stamp_enabled: false });
    if (call.table === "storage:print-jobs" && call.op === "upload") return over.upload ?? ok({ path: "x" });
    if (call.table === "print_jobs" && call.op === "insert") return over.insert ?? ok({ job_number: "JOB-2026-000007" });
    return ok();
  };
}
function use(over: Parameters<typeof defaults>[0] = {}) {
  respond = defaults(over);
  fake = fakeSupabase((c) => respond(c));
}
const insertedJob = () => fake.calls.find((c) => c.table === "print_jobs" && c.op === "insert")!.values as Record<string, unknown>;
const rpcs = (name: string) => fake.calls.filter((c) => c.op === "rpc" && c.table === name);
const run = (bytes: Uint8Array = pdf3, opts: JobOptions = baseOpts(), name = "report.pdf") => createPrintJob(fake.client as never, session, bytes, name, opts);

beforeEach(() => {
  evaluateJobPolicy.mockReset();
  evaluateJobPolicy.mockResolvedValue({
    result: { action: "allow", reasons: [] },
    quotaLimit: 100,
    adminsBypassRestrictions: false,
    quotaBasis: "physical_sheets",
    groupIds: [],
  });
  use();
});

describe("createPrintJob: success", () => {
  it("returns the job (no redirect) and stores the same row the website always stored", async () => {
    const res = await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "none", copies: 2, pageRange: "" } }));
    expect(res).toEqual({ ok: true, jobId: expect.any(String), jobNumber: "JOB-2026-000007", status: "approved", heldReason: null, policyReasons: [] });
    if (!res.ok) return;

    const row = insertedJob();
    expect(row).toMatchObject({
      id: res.jobId,
      organization_id: ORG,
      created_by: USER,
      printer_id: "printer-1",
      printer_profile_id: "profile-1",
      status: "approved",
      original_file_name: "report.pdf",
      source_pdf_pages: 3,
      copies: 2,
      color_mode: "bw",
      duplex: true,
      paper_size: "letter",
      finishing: { staple: false, booklet: false, punch: false },
      held_reason: null,
      page_range: null,
      policy_action: "allow",
      expires_at: null,
    });
    expect(row.approved_at).toEqual(expect.any(String));
    // A web job leaves the IPP columns out entirely (they default), so the insert is what it always was.
    expect(row).not.toHaveProperty("source");
    expect(row).not.toHaveProperty("device_id");
    expect(row).not.toHaveProperty("ipp_user_agent");

    const uploads = fake.calls.filter((c) => c.op === "upload").map((c) => (c.values as { path: string }).path);
    expect(uploads).toEqual([`org/${ORG}/jobs/${res.jobId}/original.pdf`]);
    expect(rpcs("check_rate_limit")[0]!.values).toMatchObject({ p_key: `print_submit:${USER}`, p_max_count: 20, p_window_seconds: 300 });
    expect(rpcs("adjust_monthly_usage")[0]!.values).toMatchObject({ p_mode: "reserve", p_user_id: USER, p_organization_id: ORG, p_limit: 100 });
    const events = fake.calls.find((c) => c.table === "print_job_events")!.values as Array<{ event_type: string; actor_type: string; actor_id: string }>;
    expect(events.map((e) => e.event_type)).toEqual(["JOB_CREATED", "PDF_UPLOADED", "PREFLIGHT_COMPLETED", "POLICY_EVALUATED", "APPROVED"]);
    expect(events.every((e) => e.actor_type === "user" && e.actor_id === USER)).toBe(true);
  });

  it("only touches the database through from()/rpc()/storage: no auth.uid() or session needed (service-role safe)", async () => {
    // fakeSupabase has no `auth` object, so any supabase.auth.* call in the pipeline would have thrown above.
    expect((fake.client as Record<string, unknown>).auth).toBeUndefined();
    const res = await run();
    expect(res.ok).toBe(true);
  });

  it("pending_approval and denied are successful creations with the policy's outcome", async () => {
    evaluateJobPolicy.mockResolvedValue({ result: { action: "require_approval", reasons: ["Needs a teacher"] }, quotaLimit: null, adminsBypassRestrictions: false, quotaBasis: "physical_sheets", groupIds: [] });
    let res = await run();
    expect(res).toMatchObject({ ok: true, status: "pending_approval", policyReasons: ["Needs a teacher"] });
    expect(insertedJob().expires_at).toEqual(expect.any(String));
    expect(rpcs("adjust_monthly_usage")).toHaveLength(1);

    use();
    evaluateJobPolicy.mockResolvedValue({ result: { action: "deny", reasons: ["No color"] }, quotaLimit: null, adminsBypassRestrictions: false, quotaBasis: "physical_sheets", groupIds: [] });
    res = await run();
    expect(res).toMatchObject({ ok: true, status: "denied", policyReasons: ["No color"] });
    expect(rpcs("adjust_monthly_usage")).toHaveLength(0); // a denied job reserves nothing
  });

  it("an approver's own job skips the approval step, but a denial still blocks it", async () => {
    const approver: JobSession = { userId: USER, membership: { organization_id: ORG, role: "approver", department: null } };
    const runAs = () => createPrintJob(fake.client as never, approver, pdf3, "report.pdf", baseOpts());
    evaluateJobPolicy.mockResolvedValue({ result: { action: "require_approval", reasons: ["Needs a teacher"] }, quotaLimit: null, adminsBypassRestrictions: false, quotaBasis: "physical_sheets", groupIds: [] });
    let res = await runAs();
    expect(res).toMatchObject({ ok: true, status: "approved" });
    expect(insertedJob().policy_bypassed_for_admin).toBe(true); // disclosed, like the admin bypass

    use();
    evaluateJobPolicy.mockResolvedValue({ result: { action: "deny", reasons: ["No color"] }, quotaLimit: null, adminsBypassRestrictions: false, quotaBasis: "physical_sheets", groupIds: [] });
    res = await runAs();
    expect(res).toMatchObject({ ok: true, status: "denied" });
  });

  it("a big job (over 1000 B&W sheets by default) is never refused: the website asks first, nothing uploaded or reserved", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 11; i++) doc.addPage([612, 792]);
    const pdf11 = await doc.save();
    const big = { sides: "one", staple: "none", booklet: "none", copies: 99, pageRange: "" } as const;
    const res = await run(pdf11, baseOpts({ choices: big }));
    expect(res).toMatchObject({ ok: false, kind: "needs_confirm", needsConfirm: { bigJob: { sheets: 1089, limit: 1000 } } });
    expect(fake.calls.some((c) => c.op === "upload")).toBe(false);
    expect(rpcs("adjust_monthly_usage")).toHaveLength(0);
    // "Yes, print it" sends the same job with confirmBigJob
    use();
    expect((await run(pdf11, baseOpts({ choices: big, confirmBigJob: true }))).ok).toBe(true);
    // a print-dialog job cannot be asked: it is held with a plain reason
    use();
    const ipp = await run(pdf11, baseOpts({ choices: big, source: "ipp", deviceId: "d1" }));
    expect(ipp).toMatchObject({ ok: true, status: "held" });
    expect(ipp.ok && ipp.heldReason).toMatch(/big job: about 1089 sheets/);
    // it waits only until the end of the day (organization time zone, New York by default), then the sweep expires it
    const expires = Date.parse(insertedJob().expires_at as string);
    expect(expires).toBeGreaterThan(Date.now());
    expect(expires - Date.now()).toBeLessThanOrEqual(25 * 3600 * 1000);
    // a job under the limit is unaffected
    use();
    expect((await run(pdf11, baseOpts({ choices: { ...big, copies: 90 } }))).ok).toBe(true);
  });

  it("the same file and settings sent within 2 minutes: the website asks first, a print-dialog job is held", async () => {
    const dupResponder = (c: FakeCall): FakeResult =>
      c.table === "print_jobs" && c.op === "select" && c.filters.some((f) => f[1] === "finishing->>duplicateKey")
        ? ok([{ job_number: "JOB-2026-000700", created_at: new Date(Date.now() - 60_000).toISOString() }])
        : defaults()(c);
    respond = dupResponder;
    fake = fakeSupabase((c) => respond(c));
    const res = await run();
    expect(res).toMatchObject({ ok: false, kind: "needs_confirm", needsConfirm: { duplicate: { jobNumber: "JOB-2026-000700", minutesAgo: 1 } } });
    expect(fake.calls.some((c) => c.op === "upload")).toBe(false);
    // only jobs that were sent or are on their way count, and only this person's, in this organization, in the last 2 minutes
    const q = fake.calls.find((c) => c.table === "print_jobs" && c.op === "select" && c.filters.some((f) => f[1] === "finishing->>duplicateKey"))!;
    expect(q.filters).toEqual(expect.arrayContaining([["eq", "created_by", USER], ["eq", "organization_id", ORG], ["gte", "created_at", expect.any(String)]]));
    expect(JSON.stringify(q.filters)).not.toContain('"held"');
    // "Yes, print it again"
    fake = fakeSupabase((c) => respond(c));
    expect((await run(pdf3, baseOpts({ confirmDuplicate: true }))).ok).toBe(true);
    // print dialog: held until the end of the day
    fake = fakeSupabase((c) => respond(c));
    const ipp = await run(pdf3, baseOpts({ source: "ipp", deviceId: "d1" }));
    expect(ipp).toMatchObject({ ok: true, status: "held" });
    expect(ipp.ok && ipp.heldReason).toMatch(/same file with the same settings a moment ago \(JOB-2026-000700\)/);
  });

  it("refuses another job when the person already has too many waiting or printing", async () => {
    respond = (c) => (c.table === "print_jobs" && c.op === "select" ? { data: null, error: null, count: 10 } : defaults()(c));
    fake = fakeSupabase((c) => respond(c));
    const res = await run();
    expect(res).toMatchObject({ ok: false, code: "rate_limited" });
    expect(!res.ok && res.kind === "error" && res.error).toMatch(/waiting or printing/i);
    expect(fake.calls.some((c) => c.op === "upload" || c.op === "insert")).toBe(false);
  });

  it("records an IPP job's origin on the row and in its first event", async () => {
    const res = await run(pdf3, baseOpts({ source: "ipp", deviceId: "device-1", ippUserAgent: "Windows IPP" }));
    expect(res.ok).toBe(true);
    expect(insertedJob()).toMatchObject({ source: "ipp", device_id: "device-1", ipp_user_agent: "Windows IPP" });
    const events = fake.calls.find((c) => c.table === "print_job_events")!.values as Array<{ event_type: string; metadata: unknown }>;
    expect(events[0]).toMatchObject({ event_type: "JOB_CREATED", metadata: { source: "ipp", deviceId: "device-1" } });
  });
});

describe("createPrintJob: held path", () => {
  it("forcedHeldReason creates the job as held with that reason and reserves nothing", async () => {
    const res = await run(pdf3, baseOpts({ forcedHeldReason: "Flip on the short edge is not available from the print dialog yet." }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: "Flip on the short edge is not available from the print dialog yet.", policyReasons: [] });
    expect(insertedJob()).toMatchObject({
      status: "held",
      held_reason: "Flip on the short edge is not available from the print dialog yet.",
      policy_action: null,
      derived_file_path: null,
      approved_at: null,
    });
    expect(insertedJob().expires_at).toEqual(expect.any(String));
    expect(evaluateJobPolicy).not.toHaveBeenCalled();
    expect(rpcs("adjust_monthly_usage")).toHaveLength(0);
    const events = fake.calls.find((c) => c.table === "print_job_events")!.values as Array<{ event_type: string }>;
    expect(events.map((e) => e.event_type)).toEqual(["JOB_CREATED", "PDF_UPLOADED", "PREFLIGHT_COMPLETED"]);
  });

  it("the forced reason wins over the printer's own held reason", async () => {
    use({ profile: profileRow({ declared_capabilities: { duplex: false, staple: false, booklet: false } }) });
    const res = await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "none", copies: 1, pageRange: "" }, forcedHeldReason: "Because I said so." }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: "Because I said so." });
  });

  it("without a forced reason, the printer's own held logic still holds (website behaviour unchanged)", async () => {
    use({ profile: profileRow({ declared_capabilities: { duplex: false, staple: false, booklet: false } }) });
    const res = await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "none", copies: 1, pageRange: "" } }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: expect.stringMatching(/double-sided/) });
  });

  it("a forced hold survives a page range the document does not have: held, range dropped, both reasons kept", async () => {
    const res = await run(pdf3, baseOpts({ choices: { sides: "one", staple: "none", booklet: "none", copies: 1, pageRange: "50-60" }, forcedHeldReason: "Not available yet." }));
    expect(res).toMatchObject({ ok: true, status: "held" });
    if (!res.ok) return;
    expect(res.heldReason).toMatch(/^Not available yet\./);
    expect(res.heldReason).toMatch(/only has 3 pages/);
    expect(insertedJob().page_range).toBeNull();
  });
});

describe("createPrintJob: error path", () => {
  it("a bad range on a normal job is an inline field error (unchanged for the website)", async () => {
    const res = await run(pdf3, baseOpts({ choices: { sides: "one", staple: "none", booklet: "none", copies: 1, pageRange: "50-60" } }));
    expect(res).toMatchObject({ ok: false, kind: "error", code: "invalid_page_range", error: expect.stringMatching(/only has 3 pages/), fieldErrors: { pageRange: expect.any(String) } });
    expect(fake.calls.some((c) => c.op === "insert" || c.op === "upload")).toBe(false);
  });

  it("not a PDF: bad_pdf, nothing stored, nothing reserved", async () => {
    const res = await run(new TextEncoder().encode("hello, this is not a pdf"));
    expect(res).toMatchObject({ ok: false, kind: "error", code: "bad_pdf", error: expect.stringMatching(/PDF/) });
    expect(fake.calls.some((c) => c.op === "insert" || c.op === "upload" || c.table === "adjust_monthly_usage")).toBe(false);
  });

  it("empty and corrupt files are bad_pdf, not exceptions", async () => {
    expect(await run(new Uint8Array(0))).toMatchObject({ ok: false, code: "bad_pdf" });
    const corrupt = new TextEncoder().encode("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj garbage");
    expect(await run(corrupt)).toMatchObject({ ok: false, code: "bad_pdf" });
  });

  it("over the organization's upload limit", async () => {
    respond = (c) => (c.table === "organization_settings" ? ok({ max_upload_size_bytes: 10, quota_basis: "physical_sheets", job_approval_expiry_hours: 72 }) : defaults()(c));
    expect(await run()).toMatchObject({ ok: false, code: "too_large", error: expect.stringMatching(/exceeds/) });
  });

  it("a printer of another organization is 'not available' (explicit check, since service role bypasses RLS)", async () => {
    use({ profile: profileRow({ printers: { id: "printer-9", organization_id: "some-other-org" } }) });
    expect(await run()).toMatchObject({ ok: false, code: "printer_unavailable", error: "Selected printer is not available." });
    expect(fake.calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("no printer chosen and a missing profile", async () => {
    expect(await run(pdf3, baseOpts({ printerProfileId: "" }))).toMatchObject({ ok: false, code: "invalid_request" });
    use({ profile: null });
    expect(await run()).toMatchObject({ ok: false, code: "printer_unavailable" });
  });

  it("too many submissions", async () => {
    use({ rate: false });
    expect(await run()).toMatchObject({ ok: false, code: "rate_limited", error: expect.stringMatching(/too quickly/) });
    expect(fake.calls.filter((c) => c.table !== "check_rate_limit")).toHaveLength(0);
  });

  describe("a paused school (0068)", () => {
    const withPause = (pause: FakeResult) => {
      const rest = defaults();
      respond = (c) => (c.table === "school_pauses" ? pause : rest(c));
      fake = fakeSupabase((c) => respond(c));
    };
    const wroteNothing = () => fake.calls.every((c) => c.op !== "insert" && c.op !== "upload") && rpcs("adjust_monthly_usage").length === 0;

    for (const source of ["web", "ipp"] as const) {
      it(`takes no new job (${source}): nothing stored, no quota used`, async () => {
        withPause(ok({ organization_id: ORG }));
        const res = await run(pdf3, baseOpts({ source }));
        expect(res).toMatchObject({ ok: false, code: "school_paused", error: expect.stringMatching(/paused/) });
        expect(wroteNothing()).toBe(true);
        expect(fake.calls.find((c) => c.table === "school_pauses")!.filters).toContainEqual(["eq", "organization_id", ORG]);
      });
    }

    it("prints as before when the table is not there yet (migration not applied)", async () => {
      for (const code of ["42P01", "PGRST205"]) {
        withPause({ data: null, error: { message: "no such table", code } });
        expect(await run()).toMatchObject({ ok: true });
      }
    });

    it("refuses this one job, with try again, when the pause cannot be read", async () => {
      withPause({ data: null, error: { message: "connection reset", code: "08006" } });
      expect(await run()).toMatchObject({ ok: false, code: "pause_unknown", error: expect.stringMatching(/Try again/) });
      expect(wroteNothing()).toBe(true);
    });
  });

  it("over quota: no job row, no upload", async () => {
    use({ usage: false });
    expect(await run()).toMatchObject({ ok: false, code: "quota_exceeded", error: expect.stringMatching(/monthly print quota/) });
    expect(fake.calls.some((c) => c.op === "insert" || c.op === "upload")).toBe(false);
  });

  it("a failed insert rolls back the upload and the quota reservation, and shows no database text", async () => {
    use({ insert: failure('null value in column "x" violates not-null constraint') });
    const res = await run();
    expect(res).toMatchObject({ ok: false, code: "insert_failed", error: "Could not create the print job. Your file is still selected - submit again." });
    const removed = fake.calls.find((c) => c.op === "remove")!;
    expect((removed.values as string[])[0]).toMatch(/original\.pdf$/);
    expect(rpcs("adjust_monthly_usage").map((c) => (c.values as { p_mode: string }).p_mode)).toEqual(["reserve", "release"]);
  });

  it("a full print-server disk says so plainly (no fallback store)", async () => {
    use({ upload: { data: null, error: { message: "full", code: "disk_full" } } as FakeResult });
    const res = await run();
    expect(res).toMatchObject({ ok: false, code: "storage_failed" });
    expect((res as { error: string }).error).toMatch(/disk is full/);
    expect(rpcs("adjust_monthly_usage").map((c) => (c.values as { p_mode: string }).p_mode)).toEqual(["reserve", "release"]);
  });

  it("a failed upload rolls back the quota reservation", async () => {
    use({ upload: failure("bucket down") });
    expect(await run()).toMatchObject({ ok: false, code: "storage_failed" });
    expect(rpcs("adjust_monthly_usage").map((c) => (c.values as { p_mode: string }).p_mode)).toEqual(["reserve", "release"]);
    expect(fake.calls.some((c) => c.table === "print_jobs" && c.op === "insert")).toBe(false);
  });

  it("a booklet of a document that needs padding asks to confirm (and creates nothing)", async () => {
    const res = await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "left", copies: 1, pageRange: "" } }));
    expect(res).toEqual({ ok: false, kind: "needs_booklet_confirm", needsBookletConfirm: { sourcePages: 3, paddedPages: 4, blankPagesAdded: 1 } });
    expect(fake.calls.some((c) => c.op === "insert" || c.op === "upload")).toBe(false);
  });

  it("a confirmed booklet is imposed, stores a derived file and succeeds", async () => {
    const res = await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "left", copies: 1, pageRange: "" }, confirmBookletPadding: true }));
    expect(res).toMatchObject({ ok: true, status: "approved" });
    expect(insertedJob()).toMatchObject({ booklet_binding_side: "left", booklet_padding_added: 1, finishing: { staple: false, booklet: true, punch: false } });
    expect(insertedJob().derived_file_path).toEqual(expect.stringMatching(/derived\.pdf$/));
    // A booklet defaults to "fill the page" and records it, so a re-print repeats it.
    expect(insertedJob().finishing).toMatchObject({ bookletFit: "fill" });
  });

  it("keeps the member's 'keep original margins' choice on the job; non-booklets store no fit", async () => {
    await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "left", copies: 1, pageRange: "" }, confirmBookletPadding: true, bookletFit: "keep" }));
    expect(insertedJob().finishing).toMatchObject({ booklet: true, bookletFit: "keep" });
    use();
    await run(pdf3, baseOpts());
    expect(insertedJob().finishing).toEqual({ staple: false, booklet: false, punch: false, duplicateKey: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("a double-sided short-edge job records the flip (so the Agent sends BINDING=SHORTEDGE) and is not held; long edge records nothing", async () => {
    const res = await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "none", copies: 1, pageRange: "", flip: "short" } }));
    expect(res).toMatchObject({ ok: true, status: "approved" });
    expect(insertedJob()).toMatchObject({ duplex: true, held_reason: null, finishing: { staple: false, booklet: false, punch: false, duplexEdge: "short" } });
    use();
    await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "none", copies: 1, pageRange: "" } }));
    expect(insertedJob().finishing).toEqual({ staple: false, booklet: false, punch: false, duplicateKey: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("an 11x17 booklet is recorded on the job (finishing + paper size) so a re-print repeats it; a regular one records nothing extra", async () => {
    await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "right", copies: 1, pageRange: "" }, confirmBookletPadding: true, bookletSheet: "tabloid" }));
    expect(insertedJob()).toMatchObject({ paper_size: "tabloid", booklet_binding_side: "right", finishing: { booklet: true, bookletSheet: "tabloid" } });
    use();
    await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "left", copies: 1, pageRange: "" }, confirmBookletPadding: true }));
    expect(insertedJob().finishing).not.toHaveProperty("bookletSheet");
    expect(insertedJob().paper_size).not.toBe("tabloid");
    use();
    // the sheet only means something for a booklet
    await run(pdf3, baseOpts({ bookletSheet: "tabloid" }));
    expect(insertedJob().paper_size).not.toBe("tabloid");
    expect(insertedJob().finishing).toEqual({ staple: false, booklet: false, punch: false, duplicateKey: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
});

describe("createPrintJob: user code stamp", () => {
  const SETTINGS = { max_upload_size_bytes: 52428800, quota_basis: "physical_sheets", job_approval_expiry_hours: 72 };
  const withStamp = (settings: Record<string, unknown>, member: unknown = { user_code: "SV42", profiles: { display_name: "Sam Vogel", email: "sam@x.org" } }) => {
    respond = (c) => {
      if (c.table === "organization_settings") return ok({ ...SETTINGS, ...settings });
      if (c.table === "organization_members") return membersResponse(c, member);
      return defaults()(c);
    };
    fake = fakeSupabase((c) => respond(c));
  };
  // The member read (single row with the profile join), the org's used codes (list) and the code write (update).
  const membersResponse = (c: FakeCall, member: unknown, usedCodes: string[] = []): FakeResult => {
    if (c.op === "update") return ok([{ user_code: (c.values as { user_code: string }).user_code }]);
    if (c.single) return ok(member);
    return ok(usedCodes.map((user_code) => ({ user_code })));
  };
  const uploadsByName = () => {
    const out: Record<string, Uint8Array> = {};
    for (const c of fake.calls.filter((c) => c.op === "upload")) {
      const v = c.values as { path: string; bytes: Uint8Array };
      out[v.path.endsWith("derived.pdf") ? "derived" : "original"] = v.bytes;
    }
    return out;
  };

  it("on (the default when the columns are absent): a one-sided job gets the page-1 stamp and no extra pages, original untouched", async () => {
    withStamp({});
    const res = await run();
    expect(res.ok).toBe(true);
    const up = uploadsByName();
    expect(Buffer.from(up.original!).equals(Buffer.from(pdf3))).toBe(true);
    expect(insertedJob().derived_file_path).toEqual(expect.stringMatching(/derived\.pdf$/));
    const out = await PDFDocument.load(up.derived!);
    // Stamping every back doubled the pages sent: a 102-page one-sided job (204 with backs) printed nothing (2026-12-14).
    expect(out.getPageCount()).toBe(3);
    expect(readStamp(out, 0)?.text).toBe("SV42");
    expect(insertedJob().duplex).toBe(false);
    expect((insertedJob().finishing as { stampBackPages?: number }).stampBackPages).toBeUndefined();
  });

  it("double-sided: every back side (page 2, ...) is stamped; an odd count gets one stamped blank last page", async () => {
    withStamp({});
    expect((await run(pdf3, baseOpts({ choices: { sides: "two", staple: "none", booklet: "none", copies: 1, pageRange: "" } }))).ok).toBe(true);
    const out = await PDFDocument.load(uploadsByName().derived!);
    expect(out.getPageCount()).toBe(4);
    expect(readStamp(out, 0)).toBeNull();
    expect(readStamp(out, 1)?.text).toBe("SV42");
    expect(readStamp(out, 2)).toBeNull();
    expect(readStamp(out, 3)?.text).toBe("SV42");
    expect(insertedJob().duplex).toBe(true);
    expect((insertedJob().finishing as { stampBackPages?: number }).stampBackPages).toBe(1);
  });

  it("a printer without duplex keeps the stamp on page 1 (nothing added)", async () => {
    respond = (c) => {
      if (c.table === "organization_settings") return ok({ ...SETTINGS });
      if (c.table === "organization_members") return membersResponse(c, { user_code: "SV42", profiles: { display_name: "Sam Vogel", email: "sam@x.org" } });
      return defaults({ profile: profileRow({ declared_capabilities: { duplex: false, staple: false, booklet: false } }) })(c);
    };
    fake = fakeSupabase((c) => respond(c));
    expect((await run()).ok).toBe(true);
    const out = await PDFDocument.load(uploadsByName().derived!);
    expect(out.getPageCount()).toBe(3);
    expect(readStamp(out, 0)?.text).toBe("SV42");
    expect((insertedJob().finishing as { stampBackPages?: number }).stampBackPages).toBeUndefined();
  });

  it("special paper that cannot take a back (labels, transparencies, envelopes, index tabs) and cardstock get no stamp", async () => {
    for (const paper of ["labels", "transparency", "envelope", "indextabs", "cardstock"]) {
      withStamp({});
      expect((await run(pdf3, baseOpts({ choices: { sides: "one", staple: "none", booklet: "none", copies: 1, pageRange: "", paper } as never }))).ok, paper).toBe(true);
      expect(Object.keys(uploadsByName()), paper).toEqual(["original"]);
      expect(insertedJob().derived_file_path, paper).toBeNull();
      expect(insertedJob().finishing, paper).toMatchObject({ paperType: paper });
    }
  });

  it("other special paper (coated) is stamped like plain paper", async () => {
    withStamp({});
    expect((await run(pdf3, baseOpts({ choices: { sides: "one", staple: "none", booklet: "none", copies: 1, pageRange: "", paper: "coated" } }))).ok).toBe(true);
    expect(Object.keys(uploadsByName()).sort()).toEqual(["derived", "original"]);
  });

  it("off: nothing is stamped and no derived file is made", async () => {
    withStamp({ stamp_enabled: false });
    expect((await run()).ok).toBe(true);
    expect(Object.keys(uploadsByName())).toEqual(["original"]);
    expect(insertedJob().derived_file_path).toBeNull();
  });

  it("a member with no stored code gets a unique persistent code from their initials, saved to organization_members", async () => {
    respond = (c) => {
      if (c.table === "organization_settings") return ok({ ...SETTINGS });
      if (c.table === "organization_members") return membersResponse(c, { user_code: null, profiles: { display_name: "Rivka Cohen", email: "r@x.org" } }, ["RC"]);
      return defaults()(c);
    };
    fake = fakeSupabase((c) => respond(c));
    expect((await run()).ok).toBe(true);
    expect(readStamp(await PDFDocument.load(uploadsByName().derived!), 0)?.text).toBe("RCI");
    const saved = fake.calls.filter((c) => c.table === "organization_members" && c.op === "update");
    expect(saved.map((c) => (c.values as { user_code: string }).user_code)).toEqual(["RCI"]);
  });

  it("uses the write client (service role) to save the code, never the member client", async () => {
    const member = fakeSupabase((c) => (c.table === "organization_settings" ? ok({ ...SETTINGS }) : c.table === "organization_members" ? ok({ user_code: null, profiles: { display_name: "Rivka Cohen", email: "r@x.org" } }) : defaults()(c)));
    const writer = fakeSupabase((c) => (c.table === "organization_members" ? membersResponse(c, null) : defaults()(c)));
    const res = await createPrintJob(member.client as never, session, pdf3, "report.pdf", baseOpts({ writeClient: writer.client as never }));
    expect(res.ok).toBe(true);
    expect(member.calls.some((c) => c.op === "update")).toBe(false);
    expect(writer.calls.some((c) => c.table === "organization_members" && c.op === "update")).toBe(true);
  });

  it("if a code cannot be saved the job still prints, unstamped (never with a guessed or duplicate code)", async () => {
    respond = (c) => {
      if (c.table === "organization_settings") return ok({ ...SETTINGS });
      if (c.table === "organization_members") return c.op === "update" ? failure("down") : membersResponse(c, { user_code: null, profiles: { display_name: "Rivka Cohen", email: "r@x.org" } });
      return defaults()(c);
    };
    fake = fakeSupabase((c) => respond(c));
    expect((await run()).ok).toBe(true);
    expect(Object.keys(uploadsByName())).toEqual(["original"]);
  });

  it("no member row at all still stamps: nameless -> U + number, saved", async () => {
    withStamp({}, null);
    expect((await run()).ok).toBe(true);
    expect(readStamp(await PDFDocument.load(uploadsByName().derived!), 0)?.text).toBe("U1");
  });

  it("'code and date' shows the code plus today's date", async () => {
    withStamp({ stamp_show: "code_date" });
    expect((await run()).ok).toBe(true);
    expect(readStamp(await PDFDocument.load(uploadsByName().derived!), 0)?.text).toMatch(/^SV42 \d{4}-\d{2}-\d{2}$/);
  });

  it("a booklet is stamped AFTER imposition: page 1 of the imposed file, page count = sheet sides", async () => {
    withStamp({});
    const doc = await PDFDocument.create();
    for (let i = 0; i < 4; i++) doc.addPage([612, 792]);
    const res = await run(await doc.save(), baseOpts({ choices: { sides: "two", staple: "none", booklet: "left", copies: 1, pageRange: "" }, confirmBookletPadding: true }));
    expect(res.ok).toBe(true);
    const out = await PDFDocument.load(uploadsByName().derived!);
    expect(out.getPageCount()).toBe(2); // 4 pages -> 2 landscape sheet sides
    const { width } = out.getPage(0).getSize();
    expect(width).toBeGreaterThan(out.getPage(0).getSize().height);
    expect(readStamp(out, 0)?.text).toBe("SV42");
    expect(readStamp(out, 1)).toBeNull();
  });

  it("with a page range, the first chosen page gets the stamp", async () => {
    withStamp({});
    const res = await run(pdf3, baseOpts({ choices: { sides: "one", staple: "none", booklet: "none", copies: 1, pageRange: "2-3" } }));
    expect(res.ok).toBe(true);
    const out = await PDFDocument.load(uploadsByName().derived!);
    expect(out.getPageCount()).toBe(2);
    expect(readStamp(out, 0)?.text).toBe("SV42");
  });

  it("an IPP job (same pipeline) is stamped too", async () => {
    withStamp({});
    expect((await run(pdf3, baseOpts({ source: "ipp", deviceId: "d1" }))).ok).toBe(true);
    expect(readStamp(await PDFDocument.load(uploadsByName().derived!), 0)?.text).toBe("SV42");
  });

  it("a held job prints nothing yet, so it is not stamped (it is stamped when released through the same pipeline)", async () => {
    withStamp({});
    expect((await run(pdf3, baseOpts({ forcedHeldReason: "Pick options" }))).ok).toBe(true);
    expect(Object.keys(uploadsByName())).toEqual(["original"]);
  });
});

describe("createPrintJob: text safeguard (Hebrew must reach the printer unchanged)", () => {
  const SETTINGS = { max_upload_size_bytes: 52428800, quota_basis: "physical_sheets", job_approval_expiry_hours: 72 };
  const member = { user_code: "SV42", profiles: { display_name: "Sam Vogel", email: "sam@x.org" } };
  const useStamp = () => {
    respond = (c) => {
      if (c.table === "organization_settings") return ok(SETTINGS);
      if (c.table === "organization_members") return c.op === "update" ? ok([{ user_code: "SV42" }]) : c.single ? ok(member) : ok([]);
      return defaults()(c);
    };
    fake = fakeSupabase((c) => respond(c));
  };
  const derivedUpload = () => fake.calls.find((c) => c.op === "upload" && (c.values as { path: string }).path.endsWith("derived.pdf"));
  let hebrew: Uint8Array;
  let garbled: Uint8Array;
  beforeAll(async () => {
    hebrew = await makeHebrewPdf({ pages: [["שלום עולם"], ["ברוכים הבאים"]] });
    garbled = await makeHebrewPdf({ pages: [["שלום עולן"], ["ברוכים הבאים"]] });
  });
  afterEach(() => {
    stampOverride = null;
  });

  it("a Hebrew job whose derived text is intact goes through as before (stamped, derived stored)", async () => {
    useStamp();
    const res = await run(hebrew);
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
    expect(derivedUpload()).toBeDefined();
  });

  it("holds the job with a plain reason, stores no derived file and reserves no quota when the text changed", async () => {
    useStamp();
    stampOverride = () => garbled;
    const res = await run(hebrew);
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: TEXT_CHANGED_MESSAGE });
    expect(derivedUpload()).toBeUndefined();
    expect(insertedJob()).toMatchObject({ status: "held", derived_file_path: null, held_reason: TEXT_CHANGED_MESSAGE });
    expect(rpcs("adjust_monthly_usage")).toHaveLength(0);
    expect(evaluateJobPolicy).not.toHaveBeenCalled();
  });

  it("an ASCII-only job is not checked at all (a poisoned stamp result still goes through)", async () => {
    useStamp();
    stampOverride = () => garbled;
    const res = await run(pdf3);
    expect(res).toMatchObject({ ok: true, status: "approved" });
  });
});

describe("createPrintJob: separate write client (web path: member reads, service-role writes)", () => {
  // Files go to the print server's own file store, not through either Supabase client (the mock records them on
  // `fake` as "storage:print-jobs"), so only DATABASE writes are counted here.
  const WRITE_OPS = new Set(["insert", "update", "upsert", "delete"]);
  const isWrite = (c: FakeCall) => (WRITE_OPS.has(c.op) && !c.table.startsWith("storage:")) || (c.op === "rpc" && c.table === "adjust_monthly_usage");
  const fileStoreCalls = (op: string) => fake.calls.filter((c) => c.table === "storage:print-jobs" && c.op === op);

  it("sends every write (reserve, job insert, events) to writeClient and none to the member client", async () => {
    const writer = fakeSupabase((c) => defaults()(c));
    const res = await run(pdf3, baseOpts({ writeClient: writer.client as never }));
    expect(res.ok).toBe(true);
    expect(fake.calls.filter(isWrite)).toEqual([]);
    expect(writer.calls.some((c) => c.table === "print_jobs" && c.op === "insert")).toBe(true);
    expect(writer.calls.some((c) => c.op === "upload")).toBe(false);
    expect(fileStoreCalls("upload")).toHaveLength(1);
    expect(writer.calls.some((c) => c.table === "print_job_events" && c.op === "insert")).toBe(true);
    expect(writer.calls.some((c) => c.op === "rpc" && c.table === "adjust_monthly_usage")).toBe(true);
    // reads still use the member's own client
    expect(fake.calls.some((c) => c.table === "printer_profiles")).toBe(true);
  });

  it("takes created_by and organization_id from the session, whatever else is passed", async () => {
    const writer = fakeSupabase((c) => defaults()(c));
    await run(pdf3, { ...baseOpts({ writeClient: writer.client as never }), created_by: "evil", organization_id: "evil-org", status: "approved" } as never);
    const row = writer.calls.find((c) => c.table === "print_jobs" && c.op === "insert")!.values as Record<string, unknown>;
    expect(row).toMatchObject({ created_by: USER, organization_id: ORG });
  });

  it("reads the print rules and limits through writeClient: a member's own client sees none", async () => {
    const member = fakeSupabase((c) => respond(c));
    const service = fakeSupabase((c) => respond(c));
    await createPrintJob(member.client as never, session, pdf3, "r.pdf", baseOpts({ writeClient: service.client as never }));
    expect(evaluateJobPolicy.mock.calls[0]![0]).toBe(service.client);
  });

  it("makes no job and gives a plain message when the print rules cannot be read", async () => {
    evaluateJobPolicy.mockRejectedValue(new Error("relation exploded"));
    const res = await run();
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining("print rules") });
    expect(fake.calls.some((c) => c.table === "print_jobs" && c.op === "insert")).toBe(false);
  });

  it("rolls back (file removed from the file store, quota released through writeClient)", async () => {
    const writer = fakeSupabase((c) => defaults({ insert: failure("db down") })(c));
    const res = await run(pdf3, baseOpts({ writeClient: writer.client as never }));
    expect(res).toMatchObject({ ok: false, code: "insert_failed" });
    expect(fake.calls.filter(isWrite)).toEqual([]);
    expect(fileStoreCalls("remove")).toHaveLength(1);
    expect(writer.calls.filter((c) => c.op === "rpc" && c.table === "adjust_monthly_usage").map((c) => (c.values as { p_mode: string }).p_mode)).toEqual(["reserve", "release"]);
  });
});

describe("createPrintJob: PDFs with embedded attachments are sanitized, not rejected", () => {
  let withAttachment: Uint8Array;
  beforeAll(async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 3; i++) doc.addPage([612, 792]);
    await doc.attach(new Uint8Array([7, 7, 7, 7]), "x.bin", { mimeType: "application/octet-stream" });
    withAttachment = await doc.save();
  });
  const uploads = () => {
    const out: Record<string, Uint8Array> = {};
    for (const c of fake.calls.filter((c) => c.op === "upload")) {
      const v = c.values as { path: string; bytes: Uint8Array };
      out[v.path.endsWith("derived.pdf") ? "derived" : "original"] = v.bytes;
    }
    return out;
  };

  it("stores the upload as-is as the original, and a clean derived copy that the Agent will print", async () => {
    const res = await run(withAttachment);
    expect(res).toMatchObject({ ok: true, status: "approved" });
    const up = uploads();
    expect(Buffer.from(up.original!).equals(Buffer.from(withAttachment))).toBe(true);
    expect(insertedJob().derived_file_path).toEqual(expect.stringMatching(/derived\.pdf$/));
    expect(insertedJob().source_pdf_pages).toBe(3);
    expect(findActiveContent(await PDFDocument.load(up.derived!))).toEqual([]);
  });

  it("the sanitized file is what gets imposed (booklet)", async () => {
    const res = await run(withAttachment, baseOpts({ choices: { sides: "two", staple: "none", booklet: "left", copies: 1, pageRange: "" }, confirmBookletPadding: true }));
    expect(res.ok).toBe(true);
    expect(findActiveContent(await PDFDocument.load(uploads().derived!))).toEqual([]);
  });

  it("the sanitized file is what gets a page-range subset", async () => {
    const res = await run(withAttachment, baseOpts({ choices: { sides: "one", staple: "none", booklet: "none", copies: 1, pageRange: "1-2" } }));
    expect(res.ok).toBe(true);
    const out = await PDFDocument.load(uploads().derived!);
    expect(out.getPageCount()).toBe(2);
    expect(findActiveContent(out)).toEqual([]);
  });

  it("the stamp is applied to the sanitized file", async () => {
    respond = (c) => {
      if (c.table === "organization_settings") return ok({ max_upload_size_bytes: 52428800, quota_basis: "physical_sheets", job_approval_expiry_hours: 72, stamp_enabled: true });
      if (c.table === "organization_members") return ok({ user_code: "SV42", profiles: { display_name: "S", email: "s@x.org" } });
      return defaults()(c);
    };
    fake = fakeSupabase((c) => respond(c));
    const res = await run(withAttachment);
    expect(res.ok).toBe(true);
    const out = await PDFDocument.load(uploads().derived!);
    expect(readStamp(out, 0)?.text).toBe("SV42");
    expect(findActiveContent(out)).toEqual([]);
  });

  it("still fails a corrupt PDF as bad_pdf with a plain message", async () => {
    const res = await run(new TextEncoder().encode("%PDF-1.4\nnope"));
    expect(res).toMatchObject({ ok: false, code: "bad_pdf", error: expect.stringMatching(/couldn.t read/i) });
  });
});

describe("rate limit goes through the service-role (write) client (security review F3)", () => {
  it("calls check_rate_limit on writeClient, never on the member client, with the unchanged key", async () => {
    const member = fakeSupabase((c) => defaults()(c));
    const service = fakeSupabase((c) => defaults()(c));
    const res = await createPrintJob(member.client as never, session, pdf3, "r.pdf", baseOpts({ writeClient: service.client as never }));
    expect(res.ok).toBe(true);
    expect(member.calls.filter((c) => c.table === "check_rate_limit")).toHaveLength(0);
    const calls = service.calls.filter((c) => c.table === "check_rate_limit");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.values).toEqual({ p_key: `print_submit:${USER}`, p_max_count: 20, p_window_seconds: 300 });
  });

  it("still fails open (and carries on) when the limiter errors, and blocks when over the limit", async () => {
    const service = fakeSupabase((c) => (c.table === "check_rate_limit" ? failure("permission denied") : defaults()(c)));
    const member = fakeSupabase((c) => defaults()(c));
    const r1 = await createPrintJob(member.client as never, session, pdf3, "r.pdf", baseOpts({ writeClient: service.client as never }));
    expect(r1.ok).toBe(true);
    use({ rate: false });
    const r2 = await run();
    expect(r2).toMatchObject({ ok: false, code: "rate_limited" });
  });
});

describe("printer escape sequences never reach the derived file (security review F1)", () => {
  it("refuses a derived file that carries a UEL, before any quota is reserved or anything is stored", async () => {
    respond = (c) => {
      if (c.table === "organization_settings") return ok({ max_upload_size_bytes: 52428800, quota_basis: "physical_sheets", job_approval_expiry_hours: 72, stamp_enabled: true });
      if (c.table === "organization_members") return ok({ user_code: "SV42", profiles: { display_name: "S", email: "s@x.org" } });
      return defaults()(c);
    };
    fake = fakeSupabase((c) => respond(c));
    stampOverride = () => new TextEncoder().encode("%PDF-1.4\n\x1b%-12345X@PJL INFO ID");
    try {
      const res = await run();
      expect(res).toMatchObject({ ok: false, code: "bad_pdf", error: expect.stringMatching(/printer control codes/) });
    } finally {
      stampOverride = null;
    }
    expect(rpcs("adjust_monthly_usage")).toHaveLength(0);
    expect(fake.calls.filter((c) => c.op === "upload")).toHaveLength(0);
  });

  it("refuses an upload that carries a UEL as bad_pdf", async () => {
    const poisoned = new Uint8Array([...pdf3, ...new TextEncoder().encode("\x1b%-12345X@PJL INFO ID")]);
    expect(await run(poisoned)).toMatchObject({ ok: false, code: "bad_pdf", error: expect.stringMatching(/printer control codes/) });
  });
});

describe("createPrintJob: 11x17 (ledger) jobs from the print dialog", () => {
  const ledgerProfile = () => profileRow({ declared_paper_sizes: ["letter", "11x17"] });
  it("a plain 11x17 job is stored as tabloid (so the agent sends PAPER=LEDGER) and is priced and checked as 11x17", async () => {
    use({ profile: ledgerProfile() });
    const res = await run(pdf3, baseOpts({ paperSize: "11x17" }));
    expect(res.ok).toBe(true);
    expect(insertedJob()).toMatchObject({ paper_size: "tabloid", status: "approved", held_reason: null });
    expect(evaluateJobPolicy.mock.calls[0]![1]).toMatchObject({ paperSize: "11x17" });
  });
  it("a printer that does not declare 11x17 holds the job with a plain reason instead of printing on Letter", async () => {
    const res = await run(pdf3, baseOpts({ paperSize: "11x17" }));
    expect(res.ok).toBe(true);
    expect(insertedJob()).toMatchObject({ status: "held", paper_size: "letter" });
    expect(String(insertedJob().held_reason)).toMatch(/11x17/);
  });
  it("a Letter job is unchanged", async () => {
    use({ profile: ledgerProfile() });
    await run(pdf3, baseOpts({ paperSize: "letter" }));
    expect(insertedJob()).toMatchObject({ paper_size: "letter" });
  });
});


describe("createPrintJob: cardstock (finishing.paperType, no migration)", () => {
  const caps = { duplex: true, staple: true, booklet: true, punch: true };
  const choicesOf = (over: Record<string, unknown>) => ({ sides: "one" as const, staple: "none" as const, booklet: "none" as const, copies: 1, pageRange: "", ...over });

  it("stores finishing.paperType = cardstock, carried into the job and not held", async () => {
    use({ profile: profileRow({ declared_capabilities: caps, declared_paper_sizes: ["letter", "11x17"] }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ paper: "cardstock" }) }));
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
    expect(insertedJob()).toMatchObject({ paper_size: "letter", finishing: { staple: false, booklet: false, punch: false, paperType: "cardstock" } });
  });

  it("a plain job stores exactly the finishing it always did (no paperType key)", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    await run(pdf3, baseOpts());
    expect(insertedJob().finishing).toEqual({ staple: false, booklet: false, punch: false, duplicateKey: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("cardstock together with 11x17 is held with a plain reason (cardstock is only loaded in Letter)", async () => {
    use({ profile: profileRow({ declared_capabilities: caps, declared_paper_sizes: ["letter", "11x17"] }) });
    const res = await run(pdf3, baseOpts({ paperSize: "11x17", choices: choicesOf({ paper: "cardstock" }) }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: expect.stringMatching(/only loaded in Letter/) });
  });

  it("cardstock together with a booklet is held, never printed as a booklet on the wrong paper", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    const res = await run(pdf3, baseOpts({ confirmBookletPadding: true, choices: choicesOf({ sides: "two", booklet: "left", paper: "cardstock" }) }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: expect.stringMatching(/booklet cannot be printed on cardstock/i) });
  });

  it("a Windows-queue printer holds a cardstock job (it cannot be told the paper type)", async () => {
    use({ profile: profileRow({ output_mode: "queue", windows_queue_name: "Q", declared_capabilities: caps }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ paper: "cardstock" }) }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: expect.stringMatching(/cardstock/) });
  });

  it("labels are stored and not held; a Windows-queue printer holds them by name", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ paper: "labels" }) }));
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
    expect(insertedJob().finishing).toMatchObject({ paperType: "labels" });
    use({ profile: profileRow({ output_mode: "queue", windows_queue_name: "Q", declared_capabilities: caps }) });
    const q = await run(pdf3, baseOpts({ choices: choicesOf({ paper: "labels" }) }));
    expect(q).toMatchObject({ ok: true, status: "held", heldReason: expect.stringMatching(/not set up to choose labels/) });
  });

  it("only cardstock is held to Letter: coated paper on 11x17 goes through", async () => {
    use({ profile: profileRow({ declared_capabilities: caps, declared_paper_sizes: ["letter", "11x17"] }) });
    const res = await run(pdf3, baseOpts({ paperSize: "11x17", choices: choicesOf({ paper: "coated" }) }));
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
  });

  it("Print again: a stored cardstock job re-created from its row stores cardstock again", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    await run(pdf3, baseOpts({ choices: choicesOf({ paper: "cardstock" }) }));
    const stored = insertedJob();
    const again = pipelineSettingsFromJob({
      id: "j",
      organization_id: ORG,
      created_by: USER,
      original_file_name: "a.pdf",
      original_file_path: "p",
      files_purged_at: null,
      source_pdf_pages: 3,
      copies: stored.copies as number,
      duplex: stored.duplex as boolean,
      color_mode: stored.color_mode as string,
      paper_size: stored.paper_size as string,
      finishing: stored.finishing,
      staple_position: null,
      booklet_binding_side: null,
      page_range: null,
      printer_profile_id: "profile-1",
    });
    use({ profile: profileRow({ declared_capabilities: caps }) });
    await run(pdf3, baseOpts({ choices: again.choices }));
    expect(insertedJob().finishing).toMatchObject({ paperType: "cardstock" });
  });
});

describe("createPrintJob: two staples (left) and hole punch on a raw printer", () => {
  const caps = { duplex: true, staple: true, booklet: true, punch: true };
  const choicesOf = (over: Record<string, unknown>) => ({ sides: "one" as const, staple: "none" as const, booklet: "none" as const, copies: 1, pageRange: "", ...over });

  it("two staples (left): finishing carries the style, no corner is stored", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ staple: "dual-left" }) }));
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
    expect(insertedJob()).toMatchObject({ finishing: { staple: true, stapleStyle: "dual-left", punch: false }, staple_position: null });
  });

  it("hole punch: finishing.punch is stored when the profile declares punch", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ punch: true }) }));
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
    expect(insertedJob()).toMatchObject({ finishing: { staple: false, punch: true }, staple_position: null });
  });

  it("hole punch is held with the capability message while the profile does not declare punch", async () => {
    use({ profile: profileRow() });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ punch: true }) }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: expect.stringMatching(/Hole punch/) });
  });

  it("double-sided punch is allowed (proven by labelled print P1)", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ sides: "two", punch: true }) }));
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
  });

  it("combinations the printer did not do correctly are held (double-sided dual staple gave one corner staple)", async () => {
    use({ profile: profileRow({ declared_capabilities: caps }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ sides: "two", staple: "dual-left" }) }));
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: expect.stringMatching(/not tested on this printer yet/) });
  });

  it("a Windows-queue printer refuses two staples (left) instead of stapling a corner", async () => {
    use({ profile: profileRow({ output_mode: "queue", windows_queue_name: "Q", declared_capabilities: { ...caps } }) });
    const res = await run(pdf3, baseOpts({ choices: choicesOf({ staple: "dual-left" }) }));
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/Two staples \(left\)/) });
  });
});

describe("createPrintJob: PDFs with Type 3 fonts are printed as a picture copy (printer system error 2026-11-15)", () => {
  let type3: Uint8Array;
  const type3Pdf = async (pages: number) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) doc.addPage([612, 792]);
    doc.context.register(doc.context.obj({ Type: "Font", Subtype: "Type3", FontBBox: [0, 0, 1, 1], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: {}, Encoding: {}, FirstChar: 0, LastChar: 0, Widths: [0] }));
    return doc.save();
  };
  beforeAll(async () => {
    type3 = await type3Pdf(2);
  });
  const ipp = () => baseOpts({ source: "ipp", deviceId: "device-1" });
  const uploads = () => {
    const out: Record<string, Uint8Array> = {};
    for (const c of fake.calls.filter((c) => c.op === "upload")) {
      const v = c.values as { path: string; bytes: Uint8Array };
      out[v.path.endsWith("derived.pdf") ? "derived" : "original"] = v.bytes;
    }
    return out;
  };

  afterEach(() => {
    delete process.env.PRINTIO_ALLOW_TYPE3_FONTS;
  });

  it("website: refused with a plain message unless the member chose the picture copy (nothing stored)", async () => {
    const res = await run(type3);
    expect(res).toMatchObject({ ok: false, code: "needs_picture_copy_choice", error: expect.stringMatching(/Print as a picture copy/) });
    expect(fake.calls.some((c) => c.op === "upload" || (c.table === "print_jobs" && c.op === "insert"))).toBe(false);
  });

  it("website, member chose the picture copy: keeps the upload as the original and prints a font-free picture copy", async () => {
    const res = await run(type3, baseOpts({ pictureCopyConsent: true }));
    expect(res).toMatchObject({ ok: true, status: "approved" });
    const up = uploads();
    expect(Buffer.from(up.original!).equals(Buffer.from(type3))).toBe(true);
    const derived = await PDFDocument.load(up.derived!);
    expect(derived.getPageCount()).toBe(2);
    expect(Buffer.from(up.derived!).toString("latin1")).not.toContain("/Type3");
    expect(insertedJob().derived_file_path).toEqual(expect.stringMatching(/derived\.pdf$/));
    const uploaded = fake.calls.find((c) => c.table === "print_job_events" && c.op === "insert");
    expect(JSON.stringify(uploaded?.values)).toContain("printedAsPictures");
  });

  it("print dialog (IPP): never held when the picture copy works; printed as one automatically", async () => {
    const res = await run(type3, ipp());
    expect(res).toMatchObject({ ok: true, status: "approved", heldReason: null });
    expect(Buffer.from(uploads().derived!).toString("latin1")).not.toContain("/Type3");
    const uploaded = fake.calls.find((c) => c.table === "print_job_events" && c.op === "insert");
    expect(JSON.stringify(uploaded?.values)).toContain("printedAsPictures");
  });

  it("print dialog (IPP): held with the short message only when the picture copy cannot be made (over the page limit)", async () => {
    const res = await run(await type3Pdf(PICTURE_COPY_MAX_PAGES + 1), ipp());
    expect(res).toMatchObject({ ok: true, status: "held", heldReason: TYPE3_HELD_MESSAGE });
  });

  it("with PRINTIO_ALLOW_TYPE3_FONTS=1 it is sent as it is (no picture copy)", async () => {
    process.env.PRINTIO_ALLOW_TYPE3_FONTS = "1";
    const res = await run(type3);
    expect(res).toMatchObject({ ok: true });
    expect(Buffer.from(uploads().derived ?? new Uint8Array()).toString("latin1")).not.toContain("DeviceGray");
  });
});

describe("createPrintJob: restricted printer (migration 0058)", () => {
  const restricted = (visible: boolean) => profileRow({ printers: { id: "printer-1", organization_id: ORG, access_mode: "restricted", visible_to_all: visible } });
  const withList = (listed: boolean) => {
    respond = (c) => (c.table === "printer_members" ? ok(listed ? { user_id: USER } : null) : defaults({ profile: restricted(true) })(c));
    fake = fakeSupabase((c) => respond(c));
  };

  it("someone not on the list is refused with a plain reason, nothing stored", async () => {
    withList(false);
    const res = await run();
    expect(res).toMatchObject({ ok: false, code: "printer_unavailable" });
    expect(fake.calls.some((c) => c.op === "upload")).toBe(false);
  });

  it("someone on the list prints", async () => {
    withList(true);
    expect((await run()).ok).toBe(true);
  });

  it("an org admin prints without being on the list", async () => {
    withList(false);
    const admin: JobSession = { userId: USER, membership: { organization_id: ORG, role: "org_admin", department: null } };
    expect((await createPrintJob(fake.client as never, admin, pdf3, "report.pdf", baseOpts())).ok).toBe(true);
  });
});
