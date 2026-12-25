import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computeCostCents, computePrintMath, narrowSuppliesSnapshot, type PricingConfig } from "@printio/shared";
import { describeDatabaseError } from "@/lib/action-errors";
import type { Database, TablesInsert } from "@/lib/database.types";
import { DISK_FULL_MESSAGE, fileBucket } from "@/lib/files/store";
import { logger } from "@/lib/logger";
import { preflightPdf } from "@/lib/pdf/preflight";
import { createTestPrintPdf } from "@/lib/pdf/test-print";
import { isPrinterProfileIconKey } from "@/lib/printer-profile-icons";
import { parseOutputTarget, type OutputTarget } from "@/lib/printers/raw-target";
import { isTrayKey, mergeTrayLabels } from "@/lib/printers/tray-labels";
import { jobFilePath, PRINT_JOBS_BUCKET } from "@/lib/storage";
import { pauseRefusal } from "@/lib/school-pause";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * Changing printers and print queues: the validation and the writes, used by the school admin's own actions
 * (app/admin/printers/actions.ts, with their session client) and by "Help from Printio" (app/platform/**, with the
 * service role). Authorization is the CALLER's job. Every function here stays inside `organizationId` by itself, so
 * it is safe with a client that skips row security.
 */
export interface OpContext {
  db: SupabaseClient<Database>;
  organizationId: string;
  actorId: string;
  /** The school's activity log. "Help from Printio" keeps its own record instead and passes a no-op. */
  audit(entry: { action: string; target_type: string; target_id: string; metadata: Record<string, unknown> }): Promise<void>;
}

/** An OpContext whose audit entries go to the school's activity log through the same client. */
export function schoolOpContext(db: SupabaseClient<Database>, organizationId: string, actorId: string): OpContext {
  return {
    db,
    organizationId,
    actorId,
    async audit(entry) {
      await db.from("audit_logs").insert({ organization_id: organizationId, actor_id: actorId, ...entry, metadata: entry.metadata as never });
    },
  };
}

export interface PrinterActionState {
  error?: string;
  /** One-line confirmation for an action whose success isn't otherwise
   *  visible on the page - see components/ui's FormSuccess for why every
   *  such admin action says something rather than nothing. */
  success?: string;
}

export async function createPrinter(ctx: OpContext, formData: FormData): Promise<PrinterActionState> {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "Name is required." };

  const { error } = await ctx.db.from("printers").insert({
    organization_id: ctx.organizationId,
    name,
    vendor: String(formData.get("vendor") ?? "") || null,
    model: String(formData.get("model") ?? "") || null,
    location: String(formData.get("location") ?? "") || null,
  });
  if (error) return { error: describeDatabaseError(error, "Couldn't add that printer.") };
  return {};
}

export async function updatePrinter(ctx: OpContext, formData: FormData): Promise<PrinterActionState> {
  const printerId = String(formData.get("printerId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!printerId) return { error: "Missing printer." };
  if (!name) return { error: "Name is required." };

  const { data: updated, error } = await ctx.db
    .from("printers")
    .update({
      name,
      vendor: String(formData.get("vendor") ?? "").trim() || null,
      model: String(formData.get("model") ?? "").trim() || null,
      location: String(formData.get("location") ?? "").trim() || null,
    })
    .eq("id", printerId)
    .eq("organization_id", ctx.organizationId)
    .select("id")
    .maybeSingle();
  if (error) return { error: describeDatabaseError(error, "Couldn't save that printer.") };
  if (!updated) return { error: "Printer not found in your organization." };
  return { success: "Printer saved." };
}

/**
 * Saves the admin's names for a printer's paper trays (printers.tray_labels, migration 0060). Display only. Only trays in
 * the printer's latest snapshot can be named (lib/printers/tray-labels.ts); fields are named `tray_<key>`.
 */
export async function saveTrayLabels(ctx: OpContext, formData: FormData): Promise<PrinterActionState> {
  const printerId = String(formData.get("printerId") ?? "");
  if (!printerId) return { error: "Missing printer." };
  const { data: printer, error: readError } = await ctx.db
    .from("printers")
    .select("id, supplies, tray_labels")
    .eq("id", printerId)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle();
  if (readError) return { error: describeDatabaseError(readError, "Couldn't read that printer.") };
  if (!printer) return { error: "Printer not found in your organization." };
  const snapshot = narrowSuppliesSnapshot(printer.supplies);
  if (!snapshot || snapshot.trays.length === 0) return { error: "The print server has not read this printer's trays yet." };

  const submitted = new Map<string, unknown>();
  for (const [name, value] of formData.entries()) {
    const key = name.startsWith("tray_") ? name.slice("tray_".length) : "";
    if (isTrayKey(key)) submitted.set(key, value);
  }
  const trayLabels = mergeTrayLabels(printer.tray_labels, snapshot.trays.map((t) => t.key), submitted);

  const { data: updated, error } = await ctx.db
    .from("printers")
    .update({ tray_labels: trayLabels })
    .eq("id", printerId)
    .eq("organization_id", ctx.organizationId)
    .select("id")
    .maybeSingle();
  if (error) return { error: describeDatabaseError(error, "Couldn't save the tray names.") };
  if (!updated) return { error: "Printer not found in your organization." };

  return { success: "Tray names saved." };
}

/** The administrator-declared shape of a printer_profile, as read off either
 *  the create or the edit form. Not exported - a "use server" file may only
 *  export async functions, and this is an implementation detail of the two
 *  actions below regardless. */
interface ParsedProfileForm {
  agentId: string;
  key: string;
  label: string;
  description: string | null;
  iconKey: string | null;
  output: OutputTarget;
  declaredPaperSizes: string[];
  declaredCapabilities: { duplex: boolean; color: boolean; staple: boolean; booklet: boolean; punch: boolean };
  bookletBindingSide: "left" | "right";
  isDefault: boolean;
}

/**
 * Shared field parsing/validation for createPrinterProfileAction and
 * updatePrinterProfileAction, so the two can never drift on the key format,
 * the icon allow-list, or how an empty paper-size list is defaulted. Returns
 * either the parsed row or the exact admin-facing error to show.
 *
 * Purely a parser: it performs no authorization and no I/O. Ownership of the
 * printer and of the target agent is re-checked against the caller's own
 * organization by each action, after this returns (sec 3.2).
 */
function parsePrinterProfileForm(formData: FormData): { ok: true; value: ParsedProfileForm } | { ok: false; error: string } {
  const agentId = String(formData.get("agentId") ?? "");
  const key = String(formData.get("key") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim();
  const paperSizes = String(formData.get("paperSizes") ?? "letter")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!agentId || !key || !label) {
    return { ok: false, error: "Agent, key and label are required." };
  }
  const output = parseOutputTarget({
    outputMode: String(formData.get("outputMode") ?? "queue"),
    windowsQueueName: String(formData.get("windowsQueueName") ?? ""),
    rawHost: String(formData.get("rawHost") ?? ""),
    rawPort: String(formData.get("rawPort") ?? ""),
    rawStaplePosition: String(formData.get("rawStaplePosition") ?? ""),
  });
  if (!output.ok) return { ok: false, error: output.error };
  if (!/^[a-z0-9_]+$/.test(key)) {
    return { ok: false, error: "Key must be lowercase letters, numbers, underscores only." };
  }

  const iconKeyRaw = String(formData.get("iconKey") ?? "").trim();
  if (iconKeyRaw && !isPrinterProfileIconKey(iconKeyRaw)) {
    // Defense in depth - the DB CHECK constraint is the actual enforcement,
    // this just gives a friendlier error than a raw Postgres one. The picker
    // UI only ever submits one of the allow-listed values.
    return { ok: false, error: "Not a recognized icon." };
  }

  return {
    ok: true,
    value: {
      agentId,
      key,
      label,
      description: String(formData.get("description") ?? "").trim() || null,
      iconKey: iconKeyRaw || null,
      output: output.value,
      declaredPaperSizes: paperSizes.length > 0 ? paperSizes : ["letter"],
      declaredCapabilities: {
        duplex: formData.get("duplex") === "on",
        color: formData.get("color") === "on",
        staple: formData.get("staple") === "on",
        booklet: formData.get("booklet") === "on",
        punch: formData.get("punch") === "on",
      },
      bookletBindingSide: formData.get("bookletBindingSide") === "right" ? "right" : "left",
      isDefault: formData.get("isDefault") === "on",
    },
  };
}

export async function createPrinterProfile(ctx: OpContext, formData: FormData): Promise<PrinterActionState> {
  const printerId = String(formData.get("printerId") ?? "");
  if (!printerId) return { error: "All fields except paper sizes are required." };

  const parsed = parsePrinterProfileForm(formData);
  if (!parsed.ok) return { error: parsed.error };
  const profile = parsed.value;

  // Verify the printer/agent belong to this org before inserting (defense in
  // depth - RLS also enforces this, but a clear error here is friendlier).
  const [{ data: printer }, { data: agent }] = await Promise.all([
    ctx.db.from("printers").select("organization_id").eq("id", printerId).maybeSingle(),
    ctx.db.from("agents").select("organization_id").eq("id", profile.agentId).maybeSingle(),
  ]);
  if (printer?.organization_id !== ctx.organizationId || agent?.organization_id !== ctx.organizationId) {
    return { error: "Printer or agent not found in your organization." };
  }

  const { error } = await ctx.db.from("printer_profiles").insert({
    printer_id: printerId,
    agent_id: profile.agentId,
    key: profile.key,
    label: profile.label,
    description: profile.description,
    icon_key: profile.iconKey,
    windows_queue_name: profile.output.windowsQueueName,
    output_mode: profile.output.outputMode,
    raw_host: profile.output.rawHost,
    raw_port: profile.output.rawPort,
    raw_staple_position: profile.output.rawStaplePosition,
    declared_paper_sizes: profile.declaredPaperSizes,
    declared_capabilities: profile.declaredCapabilities,
    booklet_binding_side: profile.bookletBindingSide,
    is_default: profile.isDefault,
  });
  if (error) return { error: describeDatabaseError(error, "Couldn't save that printer profile.") };

  return {};
}

/** Edits a queue in place. The profile stays on its current printer: moving it would rewrite what old jobs were printed on. */
export async function updatePrinterProfile(ctx: OpContext, formData: FormData): Promise<PrinterActionState & { agentIds?: string[] }> {
  const { organizationId } = ctx;
  const printerProfileId = String(formData.get("printerProfileId") ?? "");
  if (!printerProfileId) return { error: "Missing printer profile." };

  const parsed = parsePrinterProfileForm(formData);
  if (!parsed.ok) return { error: parsed.error };
  const profile = parsed.value;

  const [{ data: existing }, { data: agent }] = await Promise.all([
    ctx.db
      .from("printer_profiles")
      .select("id, agent_id, printers!inner(id, organization_id)")
      .eq("id", printerProfileId)
      .maybeSingle(),
    ctx.db.from("agents").select("organization_id").eq("id", profile.agentId).maybeSingle(),
  ]);
  if (!existing || existing.printers.organization_id !== organizationId) {
    return { error: "That printer profile isn't in your organization." };
  }
  if (!agent || agent.organization_id !== organizationId) {
    return { error: "Agent not found in your organization." };
  }

  const { data: updated, error } = await ctx.db
    .from("printer_profiles")
    .update({
      agent_id: profile.agentId,
      key: profile.key,
      label: profile.label,
      description: profile.description,
      icon_key: profile.iconKey,
      windows_queue_name: profile.output.windowsQueueName,
      output_mode: profile.output.outputMode,
      raw_host: profile.output.rawHost,
      raw_port: profile.output.rawPort,
      raw_staple_position: profile.output.rawStaplePosition,
      declared_paper_sizes: profile.declaredPaperSizes,
      declared_capabilities: profile.declaredCapabilities,
      booklet_binding_side: profile.bookletBindingSide,
      is_default: profile.isDefault,
    })
    .eq("id", printerProfileId)
    .select("id")
    .maybeSingle();
  if (error) return { error: describeDatabaseError(error, "Couldn't save that printer profile.") };
  if (!updated) return { error: "That printer profile isn't in your organization." };

  await ctx.audit({
    action: "printer_profile.updated",
    target_type: "printer_profiles",
    target_id: printerProfileId,
    // What an admin will actually want to reconstruct later is which queue
    // and which machine this logical profile pointed at, since that is what
    // silently changes where paper comes out.
    metadata: {
      outputMode: profile.output.outputMode,
      windowsQueueName: profile.output.windowsQueueName,
      rawHost: profile.output.rawHost,
      rawPort: profile.output.rawPort,
      agentId: profile.agentId,
      previousAgentId: existing.agent_id,
    },
  });

  return {
    agentIds: [...new Set([existing.agent_id, profile.agentId])],
    success:
      profile.output.outputMode === "raw"
        ? `Saved - this profile now prints directly to ${profile.output.rawHost}:${profile.output.rawPort}.`
        : `Saved - this profile now prints to "${profile.output.windowsQueueName}".`,
  };
}

/** Removes a queue no job has ever used (print_jobs keeps naming the profile it was printed on). */
export async function deletePrinterProfile(ctx: OpContext, formData: FormData): Promise<PrinterActionState & { agentIds?: string[] }> {
  const { organizationId } = ctx;
  const printerProfileId = String(formData.get("printerProfileId") ?? "");
  if (!printerProfileId) return { error: "Missing printer profile." };

  const { data: existing } = await ctx.db
    .from("printer_profiles")
    .select("id, label, agent_id, printers!inner(organization_id)")
    .eq("id", printerProfileId)
    .maybeSingle();
  if (!existing || existing.printers.organization_id !== organizationId) {
    return { error: "That printer profile isn't in your organization." };
  }

  const { count } = await ctx.db
    .from("print_jobs")
    .select("id", { count: "exact", head: true })
    .eq("printer_profile_id", printerProfileId);
  if (count && count > 0) {
    return {
      error: `${count} print job${count === 1 ? " has" : "s have"} been sent to this profile, so it can't be deleted without breaking their history - edit it instead to point it at a different queue.`,
    };
  }

  const { error } = await ctx.db.from("printer_profiles").delete().eq("id", printerProfileId);
  if (error) return { error: describeDatabaseError(error, "Couldn't delete that printer profile.") };

  await ctx.audit({
    action: "printer_profile.deleted",
    target_type: "printer_profiles",
    target_id: printerProfileId,
    metadata: { label: existing.label, agentId: existing.agent_id },
  });

  return { agentIds: [existing.agent_id] };
}

/**
 * "Send test print" - puts a real, one-page print job through the real
 * pipeline against any printer_profile in the caller's own organization, so
 * an admin can prove a queue works end to end without waiting for a user
 * to submit something.
 *
 * What makes it a genuine test rather than a simulation: everything after the
 * PDF is generated is the ordinary path a user's essay takes. The
 * generated PDF goes through the same `preflightPdf` (docs/architecture.md
 * sec 5), is uploaded to the same private, org-scoped bucket under the same
 * `jobFilePath` convention (sec 3.3), and becomes a `print_jobs` row in
 * `approved` - which is exactly what /api/agents/jobs/claimable offers, what
 * the Agent claims and leases, what /download-url signs a URL for, and what
 * the Agent hands to SumatraPDF on the profile's Windows queue (sec 9-13).
 * No branch anywhere in the Agent, the job API, or the job state machine
 * knows or cares that this job is a test.
 *
 * What it deliberately skips is only what belongs to a *person's* job:
 *   - Policy evaluation and approval. A test print must not sit in the
 *     approval queue waiting for the very admin who sent it, and an org whose
 *     rules deny (say) all color would otherwise be unable to test its own
 *     printer. `policy_action` is left null rather than faked as "allow" -
 *     nothing evaluated, so nothing is claimed to have.
 *   - Quota. Nothing is reserved here, which is why `is_test_print` must also
 *     stop the completion/failure paths from consuming or releasing anything
 *     for this job (see app/api/agents/jobs/[jobId]/status and the cron
 *     sweep): releasing a reservation that never existed would decrement some
 *     other pending job's live reservation on the shared monthly_usage row.
 *
 * Authorization is the same defense-in-depth shape as every other action
 * here: org_admin only, and the profile id from the form is re-checked
 * against the caller's own organization through its printer's
 * organization_id before anything is generated, uploaded or written - RLS is
 * still the backstop, this is just the clear error (sec 3.2).
 */
export async function sendTestPrint(
  ctx: OpContext,
  formData: FormData,
  { sentBy, filePrefix = "Printio test print" }: { sentBy: string; filePrefix?: string },
): Promise<{ error: string } | { error?: undefined; jobId: string; agentId: string }> {
  const { organizationId } = ctx;
  const printerProfileId = String(formData.get("printerProfileId") ?? "");
  if (!printerProfileId) return { error: "Choose which printer profile to test." };

  // Same DB-backed fixed-window limiter the submit path uses (and for the
  // same reason - Vercel has no shared process to count in, see
  // supabase/migrations/0012_rate_limiting.sql). Keyed separately from
  // print_submit so a burst of test prints can't eat an admin's own
  // allowance for real submissions, or vice versa. Deliberately lower: a
  // double-clicked button should cost paper once, not ten times.
  // Through the service-role client: members no longer have EXECUTE on check_rate_limit (migration 0037). The
  // org_admin check above is what authorizes this call; the key is the caller's own id, as before.
  const { data: withinLimit, error: rateLimitError } = await createServiceRoleClient().rpc("check_rate_limit", {
    p_key: `test_print:${ctx.actorId}`,
    p_max_count: 10,
    p_window_seconds: 300,
  });
  if (rateLimitError) {
    logger.error("test print rate limit check failed", { userId: ctx.actorId, error: rateLimitError.message });
  } else if (!withinLimit) {
    return { error: "You've sent a lot of test prints in the last few minutes. Wait a moment and try again." };
  }

  const paused = await pauseRefusal(createServiceRoleClient(), organizationId);
  if (paused) return { error: paused.code === "school_paused" ? "Printing is paused for this school, so no test page was sent." : paused.message };

  const [{ data: profile }, { data: organization }, { data: settings }] = await Promise.all([
    ctx.db
      .from("printer_profiles")
      .select("*, printers!inner(id, name, organization_id)")
      .eq("id", printerProfileId)
      .maybeSingle(),
    ctx.db.from("organizations").select("name").eq("id", organizationId).maybeSingle(),
    ctx.db.from("organization_settings").select("max_upload_size_bytes").eq("organization_id", organizationId).maybeSingle(),
  ]);
  // Never trust the client-supplied profile id: it only counts if its own
  // printer belongs to the caller's organization.
  if (!profile || profile.printers.organization_id !== organizationId) {
    return { error: "That printer profile isn't in your organization." };
  }

  const paperSize = profile.declared_paper_sizes[0] ?? "letter";
  const sentAt = new Date();
  const jobId = crypto.randomUUID();

  const pdfBytes = await createTestPrintPdf({
    profileLabel: profile.label,
    windowsQueueName: profile.windows_queue_name ?? (profile.raw_host ? `direct to ${profile.raw_host}:${profile.raw_port}` : "(none)"),
    printerName: profile.printers.name,
    sentBy,
    organizationName: organization?.name ?? "This organization",
    jobId,
    sentAt,
    paperSize,
  });

  // The real preflight, not a rubber stamp: if this ever fails, the generator
  // above is producing something the ordinary upload path would reject too,
  // and that is worth surfacing rather than printing anyway.
  const preflight = await preflightPdf(pdfBytes, { maxSizeBytes: settings?.max_upload_size_bytes ?? 52428800 });
  if (!preflight.ok) {
    logger.error("generated test print failed preflight", { organizationId, printerProfileId, reason: preflight.reason });
    return { error: "Couldn't build a valid test page for this printer. Nothing was sent." };
  }

  // One page, one copy, black & white, single-sided, and no finishing flags
  // requested. That last part is the point rather than a limitation: what a
  // queue's driver defaults actually do (staple, fold, saddle-stitch) is
  // precisely what Printio cannot introspect (docs/architecture.md sec 9), so
  // a test print asks for nothing and lets the sheet that comes out show the
  // admin what that queue is really configured to do.
  const printMath = computePrintMath({ pageCount: preflight.pageCount, copies: 1, duplex: false, booklet: false });
  const costCents = computeCostCents({
    printedSides: printMath.printedSides,
    copies: 1,
    colorMode: "bw",
    paperSize,
    finishingStaple: false,
    finishingBooklet: false,
    pricing: (profile.pricing as unknown as PricingConfig | null) ?? null,
  });

  // Writes for the job (storage object, print_jobs row, events) use the service role: members, admins included, have
  // no direct INSERT on print_jobs or the print-jobs bucket (migration 0034). Everything written is built above from
  // the session (org_admin of THIS organization, created_by = the caller) and the verified profile - the form only
  // supplied the profile id, which was checked against the caller's organization.
  const service = createServiceRoleClient();
  const originalPath = jobFilePath(organizationId, jobId, "original");
  const { error: uploadError } = await fileBucket(PRINT_JOBS_BUCKET).upload(originalPath, pdfBytes, { contentType: "application/pdf" });
  if (uploadError) {
    logger.error("test print storage upload failed", { jobId, organizationId, error: uploadError.message });
    if (uploadError.code === "disk_full") return { error: DISK_FULL_MESSAGE };
    return { error: "Couldn't save the test page on the print server. Nothing was sent - try again." };
  }

  const fileName = `${filePrefix} - ${profile.label}.pdf`;
  const { error: insertError } = await service.from("print_jobs").insert({
    id: jobId,
    organization_id: organizationId,
    created_by: ctx.actorId,
    printer_id: profile.printers.id,
    printer_profile_id: profile.id,
    status: "approved",
    is_test_print: true,
    original_file_path: originalPath,
    derived_file_path: null,
    original_file_name: fileName,
    source_pdf_pages: preflight.pageCount,
    file_size_bytes: preflight.fileSizeBytes,
    copies: 1,
    color_mode: "bw",
    duplex: false,
    paper_size: paperSize,
    finishing: { staple: false, booklet: false, punch: false },
    estimated_printed_sides: printMath.printedSides,
    estimated_physical_sheets: printMath.physicalSheets,
    estimated_cost_cents: costCents,
    // Null, not 'allow': the policy engine was never run for this job, and
    // recording an outcome it never produced would make the audit trail lie.
    policy_action: null,
    policy_reasons: [],
    approved_at: sentAt.toISOString(),
    expires_at: null,
  });
  if (insertError) {
    // Don't leave the object orphaned in the bucket - the retention sweep
    // walks print_jobs rows, so a file with no row is never reclaimed.
    const { error: cleanupError } = await fileBucket(PRINT_JOBS_BUCKET).remove([originalPath]);
    if (cleanupError) {
      logger.error("failed to clean up an orphaned test print upload", { jobId, organizationId, error: cleanupError.message });
    }
    logger.error("test print job insert failed", { jobId, organizationId, error: insertError.message });
    return { error: describeDatabaseError(insertError, "Couldn't create the test print job.") };
  }

  await service.from("print_job_events").insert(
    [
      {
        event_type: "JOB_CREATED" as const,
        metadata: { testPrint: true, printerProfileId: profile.id, printerProfileLabel: profile.label },
      },
      { event_type: "PDF_UPLOADED" as const, metadata: { fileName, fileSizeBytes: preflight.fileSizeBytes } },
      { event_type: "PREFLIGHT_COMPLETED" as const, metadata: { sourcePages: preflight.pageCount, blankPagesAdded: 0 } },
      {
        event_type: "APPROVED" as const,
        metadata: {
          testPrint: true,
          reason: "Admin test print - print rules, approval and quota are deliberately skipped for a test print.",
        },
      },
    ].map((event) => ({
      job_id: jobId,
      event_type: event.event_type,
      actor_type: "admin" as const,
      actor_id: ctx.actorId,
      metadata: event.metadata,
    })),
  );

  await ctx.audit({
    action: "printer_profile.test_print_sent",
    target_type: "printer_profiles",
    target_id: profile.id,
    metadata: { jobId, printerId: profile.printers.id, agentId: profile.agent_id },
  });

  return { jobId, agentId: profile.agent_id };
}
