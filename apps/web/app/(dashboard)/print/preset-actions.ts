"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { routes } from "@/lib/routes";
import { MAX_PRESETS, cleanPresetName, parsePresetSettings, type PrintPreset } from "@/lib/print-presets";

export type PresetActionResult = { ok: true; preset?: PrintPreset } | { ok: false; error: string };

/** Saves the Print page's current choices as one of the signed-in person's own presets (their own session; RLS checks it too). */
export async function savePresetAction(input: { name: unknown; settings: unknown }): Promise<PresetActionResult> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { ok: false, error: "You are not in an organization." };
  const name = cleanPresetName(input.name);
  if (!name) return { ok: false, error: "Give it a name (up to 40 letters)." };
  const choices = parsePresetSettings(input.settings);
  if (!choices) return { ok: false, error: "Those choices could not be saved. Try again." };

  const supabase = await createClient();
  const orgId = session.membership.organization_id;
  const { count } = await supabase
    .from("print_presets")
    .select("id", { count: "exact", head: true })
    .eq("user_id", session.userId)
    .eq("organization_id", orgId);
  if ((count ?? 0) >= MAX_PRESETS) return { ok: false, error: `You can keep ${MAX_PRESETS} presets. Remove one first.` };

  const { data, error } = await supabase
    .from("print_presets")
    .insert({ organization_id: orgId, user_id: session.userId, name, settings: choices })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: "Couldn't save the preset. Try again in a moment." };
  revalidatePath(routes.dashboard);
  return { ok: true, preset: { id: data.id, name, choices } };
}

/** Removes one of the signed-in person's own presets. */
export async function deletePresetAction(id: unknown): Promise<PresetActionResult> {
  const session = await requireSessionOrRedirect();
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "That preset was not found." };
  const supabase = await createClient();
  const { error } = await supabase.from("print_presets").delete().eq("id", id).eq("user_id", session.userId);
  if (error) return { ok: false, error: "Couldn't remove the preset. Try again in a moment." };
  revalidatePath(routes.dashboard);
  return { ok: true };
}
