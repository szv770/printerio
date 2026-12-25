import type { createClient } from "@/lib/supabase/server";
import { isSupportLevel, REQUEST_DAYS, type SupportLevel } from "./levels";

export interface OpenRequest {
  who: string;
  reason: string;
  at: string;
  level: SupportLevel;
}

/** The team's unanswered request at this school, read with the admin's own session. */
export async function loadOpenRequest(supabase: Awaited<ReturnType<typeof createClient>>, organizationId: string) {
  const { data, error } = await supabase
    .from("support_requests")
    .select("requester_name, requester_role, reason, level, created_at")
    .eq("organization_id", organizationId)
    .is("answered_at", null)
    .gte("created_at", new Date(Date.now() - REQUEST_DAYS * 24 * 3600_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  const r = data?.[0];
  const request: OpenRequest | null = r
    ? { who: `${r.requester_name} (Printio ${r.requester_role})`, reason: r.reason, at: r.created_at, level: isSupportLevel(r.level) ? r.level : "fix" }
    : null;
  return { request, error };
}
