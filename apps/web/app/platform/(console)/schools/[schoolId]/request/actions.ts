"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformRole } from "@/lib/platform/access";
import { ROLE_NAMES } from "@/lib/platform/roles";
import { SUPPORT_ROLES } from "@/lib/platform/support-access";
import type { SupportActionState } from "@/lib/platform/support-run";
import { logger } from "@/lib/logger";
import { routes } from "@/lib/routes";
import { isMissingSupport, isSupportLevel, REQUEST_DAYS, SUGGESTED_LEVEL } from "@/lib/support/levels";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/** "Request access": asks the school's admin for a level. It gives nothing; only the admin can allow it. */
export async function requestAccessAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const session = await requirePlatformRole(SUPPORT_ROLES);
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 3 || reason.length > 300) return { error: "Say in a short sentence why (3 to 300 letters)." };
  const level = formData.get("level") ?? SUGGESTED_LEVEL;
  if (!isSupportLevel(level)) return { error: "Choose what you need." };

  const db = createServiceRoleClient();
  const since = new Date(Date.now() - REQUEST_DAYS * 24 * 3600_000).toISOString();
  const { data: open, error: readError } = await db
    .from("support_requests")
    .select("id")
    .eq("organization_id", schoolId)
    .is("answered_at", null)
    .gte("created_at", since)
    .limit(1);
  if (readError) {
    return { error: isMissingSupport(readError) ? "The database needs an update first (migration 0067_support_access.sql)." : "That did not work. Try again in a minute." };
  }
  if (open && open.length > 0) return { error: "A request is already waiting for the school's admin." };

  // The database writes the line in the school's record itself.
  const { error } = await db.from("support_requests").insert({
    organization_id: schoolId,
    requested_by: session.userId,
    requester_name: (session.profile.display_name?.trim() || "Printio team member").slice(0, 200),
    requester_role: ROLE_NAMES[session.role],
    reason,
    level,
  });
  if (error) {
    logger.error("could not save a support request", { code: error.code });
    return { error: "That did not work. Try again in a minute." };
  }
  revalidatePath(routes.platformSchool(schoolId));
  return { success: "Asked. The school's admin sees it on their home page." };
}
