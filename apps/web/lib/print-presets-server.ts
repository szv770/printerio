import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { MAX_PRESETS, parsePresetSettings, type PrintPreset } from "@/lib/print-presets";

/** This person's own presets in this organization, oldest first (RLS also limits it to their own rows). A failed read is an empty list. */
export async function listPresets(supabase: SupabaseClient<Database>, userId: string, organizationId: string): Promise<PrintPreset[]> {
  const { data } = await supabase
    .from("print_presets")
    .select("id, name, settings")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: true })
    .limit(MAX_PRESETS);
  return (data ?? []).flatMap((r) => {
    const choices = parsePresetSettings(r.settings);
    return choices ? [{ id: r.id, name: r.name, choices }] : [];
  });
}
