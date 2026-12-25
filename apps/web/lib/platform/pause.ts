import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { isMissingTable } from "@/lib/school-pause";

export type SchoolPauseInfo = { state: "running" } | { state: "paused"; at: string; by: string | null } | { state: "needs-update" } | { state: "error" };

/** For the school's page on /platform: is it paused, since when, and who did it. */
export async function loadSchoolPause(db: SupabaseClient<Database>, organizationId: string): Promise<SchoolPauseInfo> {
  const { data, error } = await db.from("school_pauses").select("paused_at, paused_by").eq("organization_id", organizationId).maybeSingle();
  if (error) return { state: isMissingTable(error) ? "needs-update" : "error" };
  if (!data) return { state: "running" };
  let by: string | null = null;
  if (data.paused_by) {
    const person = await db.from("profiles").select("display_name, email").eq("id", data.paused_by).maybeSingle();
    by = person.data?.display_name || person.data?.email || null;
  }
  return { state: "paused", at: data.paused_at, by };
}

/** The paused schools, for the list of all schools. Empty when it cannot be read. */
export async function loadPausedSchools(db: SupabaseClient<Database>): Promise<string[]> {
  const { data } = await db.from("school_pauses").select("organization_id");
  return (data ?? []).map((row) => row.organization_id);
}
