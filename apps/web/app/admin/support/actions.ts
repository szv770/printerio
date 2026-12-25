"use server";

import { revalidatePath } from "next/cache";
import { describeDatabaseError } from "@/lib/action-errors";
import { requireOrgRole } from "@/lib/auth/session";
import { routes } from "@/lib/routes";
import { isMissingSupport, isSupportLevel, LEVEL_INFO } from "@/lib/support/levels";
import { createClient } from "@/lib/supabase/server";

export interface SupportChoiceState {
  error?: string;
  success?: string;
}

const NEEDS_UPDATE = "Printio needs a database update before this works (migration 0067_support_access.sql). Ask whoever looks after Printio.";

const failed = (error: { code?: string }, fallback: string): SupportChoiceState => ({
  error: isMissingSupport(error) ? NEEDS_UPDATE : describeDatabaseError(error, fallback),
});

/*
 * All of these use the admin's OWN session: the database itself only lets an active admin of this school do them
 * (migration 0067), and it sets the 24 hours. The school comes from the session, never from the form.
 */

export async function allowSupportAction(_prev: SupportChoiceState, formData: FormData): Promise<SupportChoiceState> {
  const session = await requireOrgRole(["org_admin"]);
  const level = formData.get("level");
  if (!isSupportLevel(level)) return { error: "Choose how much help to allow." };

  const supabase = await createClient();
  const { error } = await supabase.from("support_grants").insert({ organization_id: session.membership.organization_id, level });
  if (error) return failed(error, "Couldn't allow access.");

  revalidatePath(routes.adminSupport);
  revalidatePath(routes.admin);
  return { success: `Allowed for 24 hours: ${LEVEL_INFO[level].name}.` };
}

export async function stopSupportAction(): Promise<SupportChoiceState> {
  const session = await requireOrgRole(["org_admin"]);
  const supabase = await createClient();
  const { error } = await supabase
    .from("support_grants")
    .update({ stopped_at: new Date().toISOString() })
    .eq("organization_id", session.membership.organization_id)
    .is("stopped_at", null);
  if (error) return failed(error, "Couldn't stop it.");

  revalidatePath(routes.adminSupport);
  return { success: "Stopped. What is left is what the Look only switch says." };
}

/** The Look only switch. On unless the school turned it off; each change is written to the record by the database. */
export async function setLookOnlyAction(_prev: SupportChoiceState, formData: FormData): Promise<SupportChoiceState> {
  const session = await requireOrgRole(["org_admin"]);
  const on = formData.get("look") === "on";
  const supabase = await createClient();
  const { error } = await supabase
    .from("support_settings")
    .upsert({ organization_id: session.membership.organization_id, look_enabled: on }, { onConflict: "organization_id" });
  if (error) return failed(error, "Couldn't save the switch.");

  revalidatePath(routes.adminSupport);
  return { success: on ? "Look only is on." : "Look only is off." };
}

export async function declineSupportAction(): Promise<SupportChoiceState> {
  const session = await requireOrgRole(["org_admin"]);
  const supabase = await createClient();
  const { error } = await supabase
    .from("support_requests")
    .update({ answer: "declined" })
    .eq("organization_id", session.membership.organization_id)
    .is("answered_at", null);
  if (error) return failed(error, "Couldn't answer the request.");

  revalidatePath(routes.adminSupport);
  revalidatePath(routes.admin);
  return { success: "Answered no. Nothing extra was allowed." };
}
