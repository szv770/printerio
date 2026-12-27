import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { WarningRow } from "./warnings";

/**
 * This school's warnings, read with the signed-in admin's OWN client, so row security decides (org_admin only).
 * Anything that goes wrong, including a database without migration 0069, means no warnings: never an error on the
 * admin's home page. Also nothing while Look only is off: the watcher does not look then, so an open row is old news.
 */
export async function loadAdminWarningRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  now: Date,
): Promise<WarningRow[]> {
  const dayAgo = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const [rows, look] = await Promise.all([
    supabase
      .from("health_problems")
      .select("id, kind, audience, opened_at, last_seen_at, solved_at, told_at, solved_told_at, taken_at")
      .eq("organization_id", organizationId)
      .or(`solved_at.is.null,solved_at.gte.${dayAgo}`)
      .order("opened_at", { ascending: false })
      .limit(50),
    supabase.from("support_settings").select("look_enabled").eq("organization_id", organizationId).maybeSingle(),
  ]);
  if (rows.error || look.data?.look_enabled === false) return [];
  return rows.data ?? [];
}
