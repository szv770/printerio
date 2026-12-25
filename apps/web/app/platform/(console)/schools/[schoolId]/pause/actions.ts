"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformRole } from "@/lib/platform/access";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { describeDatabaseError } from "@/lib/action-errors";
import { isMissingTable } from "@/lib/school-pause";
import { routes } from "@/lib/routes";

export interface PauseState {
  error?: string;
}

const NEEDS_UPDATE = "The database needs the latest update (0068) before a school can be paused.";

/** Owner or Developer. From now on the school takes no new prints; jobs already sent finish. */
export async function pauseSchoolAction(_prev: PauseState, formData: FormData): Promise<PauseState> {
  const session = await requirePlatformRole(["super_admin", "developer"]);
  const schoolId = String(formData.get("schoolId") ?? "");
  if (!schoolId) return { error: "Missing school." };

  const db = createServiceRoleClient();
  const { error } = await db.from("school_pauses").insert({ organization_id: schoolId, paused_by: session.userId });
  if (error) {
    if (isMissingTable(error)) return { error: NEEDS_UPDATE };
    // Already paused (a double click, or somebody else got there first): that is what was asked for.
    if (error.code !== "23505") return { error: describeDatabaseError(error, "Couldn't pause this school. Try again.") };
  } else {
    const { error: auditError } = await db.from("audit_logs").insert({
      organization_id: schoolId,
      actor_id: session.userId,
      action: "platform.school_paused",
      target_type: "organization",
      target_id: schoolId,
      metadata: {},
    });
    if (auditError) return { error: describeDatabaseError(auditError, "The school is paused, but it could not be recorded in the activity log.") };
  }
  revalidatePath(routes.platform, "layout");
  return {};
}

/** Owner or Developer. One click: the school prints again. */
export async function resumeSchoolAction(_prev: PauseState, formData: FormData): Promise<PauseState> {
  const session = await requirePlatformRole(["super_admin", "developer"]);
  const schoolId = String(formData.get("schoolId") ?? "");
  if (!schoolId) return { error: "Missing school." };

  const db = createServiceRoleClient();
  const { data, error } = await db.from("school_pauses").delete().eq("organization_id", schoolId).select("organization_id");
  if (error) return { error: isMissingTable(error) ? NEEDS_UPDATE : describeDatabaseError(error, "Couldn't turn printing back on. Try again.") };
  if (data && data.length > 0) {
    const { error: auditError } = await db.from("audit_logs").insert({
      organization_id: schoolId,
      actor_id: session.userId,
      action: "platform.school_resumed",
      target_type: "organization",
      target_id: schoolId,
      metadata: {},
    });
    if (auditError) return { error: describeDatabaseError(auditError, "Printing is back on, but it could not be recorded in the activity log.") };
  }
  revalidatePath(routes.platform, "layout");
  return {};
}
