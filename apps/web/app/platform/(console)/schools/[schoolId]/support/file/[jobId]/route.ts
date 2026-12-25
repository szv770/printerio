import { AuthError } from "@/lib/auth/session";
import { fileBucket } from "@/lib/files/store";
import { jobFilePath } from "@/lib/jobs/file-access";
import { logger } from "@/lib/logger";
import { checkSupport, REFUSED } from "@/lib/platform/support-access";
import { recordSupport } from "@/lib/platform/support-record";
import { PRINT_JOBS_BUCKET } from "@/lib/storage";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function plain(status: number, message: string): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

/**
 * Full help only: opens one job's stored PDF. The same safe path as the school's own route (app/(dashboard)/jobs/[id]/file):
 * the file path comes from the job's row, never from the request, and only a short signed link to the file store is
 * given out. The school is the granted one; a job of any other school is "not found". Written to the record first.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ schoolId: string; jobId: string }> }) {
  const { schoolId, jobId } = await params;
  let gate;
  try {
    gate = await checkSupport(schoolId, "full");
  } catch (error) {
    if (error instanceof AuthError) return plain(404, "Not found.");
    throw error;
  }
  if (!gate.ok) return plain(403, REFUSED[gate.reason]);
  if (!UUID.test(jobId)) return plain(404, "Job not found.");

  const { data: job } = await createServiceRoleClient()
    .from("print_jobs")
    .select("original_file_name, original_file_path, derived_file_path, files_purged_at")
    .eq("id", jobId)
    .eq("organization_id", gate.access.organizationId)
    .maybeSingle();
  if (!job) return plain(404, "Job not found.");
  const path = jobFilePath(job, "original");
  if (!path) return plain(410, "This job's file has been deleted.");

  if (!(await recordSupport(gate.access, { kind: "document", needs: "full", what: `Opened the document "${job.original_file_name}"` }))) {
    return plain(503, "This could not be written to the school's record, so the document was not opened.");
  }
  const { data: signed, error } = await fileBucket(PRINT_JOBS_BUCKET).createSignedUrl(path, 60);
  if (error?.code === "not_found") return plain(410, "This file is no longer kept on the print server.");
  if (error || !signed) {
    logger.error("failed to sign a job file link for support", { jobId, error: error?.message });
    return plain(502, "Could not open this file right now. Try again in a moment.");
  }
  return new Response(null, { status: 302, headers: { location: signed.signedUrl, "cache-control": "no-store" } });
}
