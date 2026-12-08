import { apiError } from "@/lib/api-errors";
import { requireAgent } from "@/lib/convert/agent-conversions";
import { CONVERSION_LEASE_SECONDS, QUEUED_GIVE_UP_MS } from "@/lib/convert/conversions";

/**
 * See docs/agent-api.md. Hands the calling agent the oldest Office file of ITS OWN school waiting to be converted, leased for
 * CONVERSION_LEASE_SECONDS. Only `queued` rows younger than QUEUED_GIVE_UP_MS (older ones the member was already told about).
 * Atomic like the other claims: one conditional UPDATE decides the winner. The answer is the id and the extension only.
 */
export async function POST(request: Request) {
  const guard = await requireAgent(request);
  if (guard instanceof Response) return guard;
  const { agent, db } = guard;

  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: candidate, error } = await db
      .from("file_conversions")
      .select("id, ext")
      .eq("organization_id", agent.organizationId)
      .eq("status", "queued")
      .gte("created_at", new Date(Date.now() - QUEUED_GIVE_UP_MS).toISOString())
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) return apiError(500, "internal_error", "Failed to look for a conversion.");
    if (!candidate) return new Response(null, { status: 204 });
    const { data: claimed, error: updateError } = await db
      .from("file_conversions")
      .update({ status: "claimed", claimed_by: agent.id, lease_until: new Date(Date.now() + CONVERSION_LEASE_SECONDS * 1000).toISOString() })
      .eq("id", candidate.id)
      .eq("status", "queued")
      .select("id")
      .maybeSingle();
    if (updateError) return apiError(500, "internal_error", "Failed to claim the conversion.");
    if (claimed) return Response.json({ conversionId: candidate.id, ext: candidate.ext });
  }
  return new Response(null, { status: 204 });
}
