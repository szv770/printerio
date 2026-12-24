import { apiError } from "@/lib/api-errors";
import { authenticateAgentRequest } from "@/lib/agent-auth";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * Atomic claim (docs/architecture.md sec 13, docs/agent-api.md). A single
 * UPDATE ... WHERE status='approved' AND (unleased OR lease-expired) is
 * race-safe against duplicate claims (Agent restart, reconnect, cloud retry) -
 * Postgres serializes concurrent UPDATEs to the same row, so only one caller
 * ever observes a matched row.
 */
export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const agent = await authenticateAgentRequest(request);
  if (!agent) return apiError(401, "unauthenticated", "Invalid or revoked agent credentials.");
  const { jobId } = await params;

  // The pause that actually matters (agents.paused). Checked here, before any
  // lookup, so an Agent holding a job id it learned before the pause - or one
  // ignoring the `paused` flag in its heartbeat response entirely - still
  // cannot take the job. Uses the claim endpoint's own documented conflict
  // shape (`{ ok: false, reason }` with a 409) rather than the generic error
  // envelope, so an older Agent build already handles it correctly as "someone
  // else got it, move on" instead of treating it as a hard API error
  // (apps/agent/src/cloud-client.ts claimJob).
  if (agent.paused) {
    return Response.json({ ok: false, reason: "agent_paused" }, { status: 409 });
  }

  const supabase = createServiceRoleClient();

  const { data: job, error: readError } = await supabase
    .from("print_jobs")
    .select("id, organization_id, printer_profile_id")
    .eq("id", jobId)
    .maybeSingle();
  // An unreadable database is not "no such job". (22P02 = not a uuid.)
  if (readError && readError.code !== "22P02") return apiError(500, "internal_error", "Failed to read the job.");
  if (!job || job.organization_id !== agent.organizationId) {
    return apiError(404, "not_found", "Job not found.");
  }
  if (!job.printer_profile_id) return apiError(409, "no_profile", "Job has no printer profile assigned.");

  const { data: profile } = await supabase
    .from("printer_profiles")
    .select("agent_id")
    .eq("id", job.printer_profile_id)
    .maybeSingle();
  if (!profile || profile.agent_id !== agent.id) {
    return apiError(403, "wrong_agent", "This job is not assigned to your agent.");
  }

  const { data: settings } = await supabase
    .from("organization_settings")
    .select("job_lease_minutes")
    .eq("organization_id", agent.organizationId)
    .maybeSingle();
  const leaseMinutes = settings?.job_lease_minutes ?? 10;
  const nowIso = new Date().toISOString();
  const leaseExpiresAt = new Date(Date.now() + leaseMinutes * 60_000).toISOString();

  const { data: claimed, error } = await supabase
    .from("print_jobs")
    .update({ status: "claimed", lease_owner_agent_id: agent.id, lease_expires_at: leaseExpiresAt })
    .eq("id", jobId)
    .eq("status", "approved")
    .or(`lease_expires_at.is.null,lease_expires_at.lt.${nowIso}`)
    .select("id")
    .maybeSingle();

  if (error) return apiError(500, "internal_error", "Failed to claim job.");
  if (!claimed) return apiError(409, "already_claimed", "Job was already claimed by another agent.");

  await supabase.from("print_job_events").insert({
    job_id: jobId,
    event_type: "AGENT_CLAIMED",
    actor_type: "agent",
    actor_id: agent.id,
    metadata: {},
  });

  // The Agent keeps a list of what it has sent and does not send a job twice. "Try again" re-uses the job id, so tell it
  // the person's latest one. Left out if it cannot be read: the Agent then does not treat this claim as a new request.
  const { data: retry, error: retryError } = await supabase
    .from("print_job_events")
    .select("id")
    .eq("job_id", jobId)
    .eq("event_type", "RETRY_SCHEDULED")
    .eq("actor_type", "user")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return Response.json({ ok: true, leaseExpiresAt, ...(retryError ? {} : { personRetry: retry ? String(retry.id) : null }) });
}
