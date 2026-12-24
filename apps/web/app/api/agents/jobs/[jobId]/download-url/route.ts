import { apiError } from "@/lib/api-errors";
import { authenticateAgentRequest } from "@/lib/agent-auth";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { fileBucket } from "@/lib/files/store";
import { rawTargetFromProfile } from "@/lib/printers/raw-target";
import { CARDSTOCK_MIN_AGENT_VERSION, compareAgentVersions, expectedRawPages, FINISHING_MIN_AGENT_VERSION, isMediaType, MEDIA_TYPES_MIN_AGENT_VERSION, type ResolvedPrintRequest } from "@printio/shared";
import { paperTypeNoun } from "@/lib/paper-types";

const SIGNED_URL_TTL_SECONDS = 300;

const JOB_COLUMNS =
  "id, organization_id, created_by, status, lease_owner_agent_id, lease_expires_at, printer_profile_id, derived_file_path, original_file_path, original_file_name, finishing, source_pdf_pages, booklet_padding_added, booklet_binding_side, staple_position, copies, color_mode, duplex, paper_size";
const PROFILE_COLUMNS = "id, windows_queue_name, output_mode, raw_host, raw_port, raw_staple_position, booklet_binding_side";

/**
 * See docs/agent-api.md. Requires an active lease held by this agent.
 * Resolves the logical print request - `windowsQueueName` is only ever
 * revealed to the authenticated Agent that owns the printer_profile, never to
 * a browser client (docs/architecture.md sec 9).
 */
export async function GET(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const agent = await authenticateAgentRequest(request);
  if (!agent) return apiError(401, "unauthenticated", "Invalid or revoked agent credentials.");
  const { jobId } = await params;

  const supabase = createServiceRoleClient();
  const { data: job, error: readError } = await supabase.from("print_jobs").select(JOB_COLUMNS).eq("id", jobId).maybeSingle();
  // An unreadable database is not "no such job". (22P02 = not a uuid.)
  if (readError && readError.code !== "22P02") return apiError(500, "internal_error", "Failed to read the job.");
  if (!job || job.organization_id !== agent.organizationId) return apiError(404, "not_found", "Job not found.");
  if (job.lease_owner_agent_id !== agent.id || !job.lease_expires_at || new Date(job.lease_expires_at) < new Date()) {
    return apiError(403, "no_lease", "You do not hold an active lease on this job.");
  }
  if (job.status !== "claimed") {
    return apiError(409, "wrong_state", `Job is in state '${job.status}', expected 'claimed'.`);
  }
  if (!job.printer_profile_id) return apiError(409, "no_profile", "Job has no printer profile assigned.");

  const { data: profile } = await supabase
    .from("printer_profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", job.printer_profile_id)
    .maybeSingle();
  if (!profile) return apiError(500, "internal_error", "Printer profile missing.");

  const jobFinishing = job.finishing as { punch?: boolean; stapleStyle?: string } | null;
  const needsNewFinishing = !!jobFinishing?.punch || !!jobFinishing?.stapleStyle;
  if (needsNewFinishing && profile.output_mode === "raw") {
    // An older Agent would ignore punch / two staples and print the pages without them: refuse, never print unfinished.
    const state = compareAgentVersions(agent.reported?.version, FINISHING_MIN_AGENT_VERSION);
    if (state === "unknown" || state === "outdated") {
      return apiError(409, "agent_outdated", "This job needs hole punch or two staples, which this print server's software is too old to do. Update the Printio agent, then try again.");
    }
  }

  const storedPaperType = (job.finishing as { paperType?: unknown } | null)?.paperType;
  const mediaType = isMediaType(storedPaperType) ? storedPaperType : null;
  if (mediaType === "cardstock" && profile.output_mode === "raw") {
    // An older Agent would ignore the paper type and print on plain paper from the normal trays: refuse, never print the wrong paper.
    const state = compareAgentVersions(agent.reported?.version, CARDSTOCK_MIN_AGENT_VERSION);
    if (state === "unknown" || state === "outdated") {
      return apiError(409, "agent_outdated", "This job asks for cardstock, which this print server's software is too old to do. Update the Printio agent, then try again.");
    }
  }
  if (mediaType && mediaType !== "cardstock" && profile.output_mode === "raw") {
    // An Agent before MEDIA_TYPES_MIN_AGENT_VERSION passes only cardstock and would print this on plain paper: refuse.
    const state = compareAgentVersions(agent.reported?.version, MEDIA_TYPES_MIN_AGENT_VERSION);
    if (state === "unknown" || state === "outdated") {
      return apiError(409, "agent_outdated", `This job asks for ${paperTypeNoun(mediaType)}, which this print server's software is too old to do. Update the Printio agent, then try again.`);
    }
  }

  // The Agent downloads from this server's own file store (app/api/files/[token]); it accepts only an absolute https
  // URL on a public host name (apps/agent/src/input-validation.ts), so the link must carry the public origin.
  if (!process.env.NEXT_PUBLIC_APP_URL?.trim()) {
    return apiError(500, "internal_error", "NEXT_PUBLIC_APP_URL is not set on the Printio server, so it cannot give the Agent a link to the document.");
  }
  const path = job.derived_file_path ?? job.original_file_path;
  const { data: signed, error: signError } = await fileBucket(PRINT_JOBS_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS, { absolute: true });
  if (signError || !signed) return apiError(500, "internal_error", "Failed to create a download URL.");

  // `keepClaimed=1` (current Agents): the job stays `claimed` - the only state from which it can be released back
  // to the queue when the printer is not available (claimed -> approved; see the release route). The Agent then
  // reports downloading/downloaded/printing itself, after the document has really been sent. Without the
  // parameter (older Agents) nothing changes: the job moves to `downloading` here. `jobStatus` tells the Agent
  // which of the two it got, so a new Agent talking to an older server (which ignores the parameter) still knows.
  const keepClaimed = new URL(request.url).searchParams.get("keepClaimed") === "1";
  if (!keepClaimed) {
    await supabase.from("print_jobs").update({ status: "downloading" }).eq("id", jobId);
    await supabase.from("print_job_events").insert({
      job_id: jobId,
      event_type: "DOWNLOAD_STARTED",
      actor_type: "agent",
      actor_id: agent.id,
      metadata: {},
    });
  }

  const finishing = job.finishing as { staple: boolean; booklet: boolean; punch: boolean };

  // For a booklet job, `derived_file_path` is the fully-IMPOSED PDF
  // (apps/web/lib/pdf/imposition.ts) - N/2 landscape sheet-sides, not the N
  // padded portrait pages that went into imposition. For a non-booklet job,
  // `derived_file_path` (when present) is still just the padded page count.
  const paddedPageCount = job.source_pdf_pages + job.booklet_padding_added;
  // Stamp-only back pages (create-print-job stampBacks): in the derived file, and a one-sided job then prints duplexed.
  const rawStampBackPages = (job.finishing as { stampBackPages?: unknown } | null)?.stampBackPages;
  const stampBackPages = job.derived_file_path && !finishing.booklet && typeof rawStampBackPages === "number" && Number.isInteger(rawStampBackPages) && rawStampBackPages > 0 ? rawStampBackPages : 0;
  const pageCount = job.derived_file_path
    ? finishing.booklet
      ? paddedPageCount / 2
      : paddedPageCount + stampBackPages
    : job.source_pdf_pages;

  // Raw (direct-to-printer) profiles carry no Windows queue; the Agent sends
  // the job straight to host:port instead.
  // The job's own choices win; null (older jobs, or nothing chosen) falls back to the printer's defaults.
  // The sender's code goes into the job name the printer shows. Best effort: no code (or a failed lookup) just means
  // the old name; it must never hold up a print.
  const { data: sender } = await supabase
    .from("organization_members")
    .select("user_code")
    .eq("organization_id", job.organization_id)
    .eq("user_id", job.created_by)
    .maybeSingle();

  const raw = rawTargetFromProfile(profile, {
    jobTitle: job.original_file_name,
    senderCode: sender?.user_code ?? null,
    bindingSide: job.booklet_binding_side === "left" || job.booklet_binding_side === "right" ? job.booklet_binding_side : null,
    staplePosition: job.staple_position === "top-left" || job.staple_position === "top-right" ? job.staple_position : null,
    stapleStyle: jobFinishing?.stapleStyle === "dual-left" ? "dual-left" : null,
    punch: !!jobFinishing?.punch,
    duplexEdge: (job.finishing as { duplexEdge?: string } | null)?.duplexEdge === "short" ? "short" : null,
    // An 11x17 booklet is stored with paper_size "tabloid": tell the printer to use 11x17 sheets (otherwise it shrinks onto letter).
    paper: job.paper_size === "tabloid" ? "ledger" : null,
    mediaType,
  });

  const printRequest: ResolvedPrintRequest = {
    jobId: job.id,
    printerProfileId: profile.id,
    windowsQueueName: raw ? "" : (profile.windows_queue_name ?? ""),
    ...(raw ? { raw } : {}),
    pageCount,
    copies: job.copies,
    colorMode: job.color_mode as "bw" | "color",
    duplex: job.duplex || stampBackPages > 0,
    paperSize: job.paper_size,
    finishing,
    // PAGE messages the printer should report (they count printed sides; printer feedback on a raw port); older Agents ignore it.
    expectedPages: expectedRawPages({ sourcePages: job.source_pdf_pages + stampBackPages, bookletPaddingAdded: job.booklet_padding_added, copies: job.copies, booklet: !!finishing.booklet }),
    // Printio has already imposed and independently scaled a booklet job's
    // pages to the exact target sheet size - request the driver print it at
    // 100%, never fit/shrink (which would re-scale an already-correct page
    // and undo the whole point of doing our own imposition). Every other
    // job type is left unset, so the Agent falls back to its own
    // PRINTIO_PRINT_FIT_MODE default (apps/agent/src/config.ts) exactly as
    // before - see apps/agent/src/orchestrator.ts.
    ...(finishing.booklet ? { fitMode: "noscale" as const } : {}),
  };

  return Response.json({
    downloadUrl: signed.signedUrl,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS,
    fileName: job.original_file_name,
    jobStatus: keepClaimed ? "claimed" : "downloading",
    printRequest,
  });
}
