import "server-only";
import { apiError } from "@/lib/api-errors";
import { authenticateAgentRequest, type AuthenticatedAgent } from "@/lib/agent-auth";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * Guards for the agent's conversion endpoints (app/api/agents/conversions/*, docs/agent-api.md). Any active agent may take
 * conversions, but only of ITS OWN school; a conversion it acts on must be leased to it.
 */

type Db = ReturnType<typeof createServiceRoleClient>;

export async function requireAgent(request: Request): Promise<{ agent: AuthenticatedAgent; db: Db } | Response> {
  const agent = await authenticateAgentRequest(request);
  if (!agent) return apiError(401, "unauthenticated", "Invalid or revoked agent credentials.");
  return { agent, db: createServiceRoleClient() };
}

export interface LeasedConversion {
  id: string;
  ext: string;
  requested_by: string;
  source_path: string;
}

/** 404 = no such conversion (or another school's); 403 = not leased to this agent or the lease ran out; 409 = not in progress. */
export async function loadLeasedConversion(db: Db, agent: AuthenticatedAgent, id: string): Promise<LeasedConversion | Response> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return apiError(404, "not_found", "Conversion not found.");
  const { data: row, error } = await db
    .from("file_conversions")
    .select("id, organization_id, ext, requested_by, source_path, status, claimed_by, lease_until")
    .eq("id", id)
    .maybeSingle();
  if (error) return apiError(500, "internal_error", "Failed to load the conversion.");
  if (!row || row.organization_id !== agent.organizationId) return apiError(404, "not_found", "Conversion not found.");
  if (row.claimed_by !== agent.id) return apiError(403, "no_lease", "You do not hold the lease on this conversion.");
  if (row.status !== "claimed") return apiError(409, "wrong_state", `Conversion is in state '${row.status}', expected 'claimed'.`);
  if (!row.lease_until || new Date(row.lease_until).getTime() < Date.now()) return apiError(403, "no_lease", "Your lease on this conversion has expired.");
  return { id: row.id, ext: row.ext, requested_by: row.requested_by, source_path: row.source_path };
}
