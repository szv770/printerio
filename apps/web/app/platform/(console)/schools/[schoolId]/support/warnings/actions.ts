"use server";

import { revalidatePath } from "next/cache";
import { isWarningKind, WARNINGS } from "@/lib/health/warnings";
import { logger } from "@/lib/logger";
import { checkSupport, REFUSED } from "@/lib/platform/support-access";
import { recordSupport } from "@/lib/platform/support-record";
import type { SupportActionState } from "@/lib/platform/support-run";
import { routes } from "@/lib/routes";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

const GONE: SupportActionState = { error: "That warning is not open any more." };
const TAKEN: SupportActionState = { error: "Somebody is already on it." };

/**
 * "I'm on it" on an early warning. Owner or Developer, only while the school's Look only is on, only an open problem
 * that is for the team; the first person wins. Written to the school's record first, so their admin can see it. It is
 * a 'view' line: with only Look only there is no 24-hour grant, and the database takes nothing else then (0067).
 */
export async function takeWarningAction(schoolId: string, problemId: string): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "look");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  if (typeof problemId !== "string" || !/^[0-9a-f-]{36}$/i.test(problemId)) return GONE;
  const db = createServiceRoleClient();
  const school = gate.access.organizationId;

  // A 24-hour grant can outlive the switch: warnings are only for schools with Look only on.
  const look = await db.from("support_settings").select("look_enabled").eq("organization_id", school).maybeSingle();
  if (look.error) return { error: REFUSED.error };
  if (look.data?.look_enabled === false) return { error: REFUSED.none };

  const found = await db
    .from("health_problems")
    .select("kind, taken_at")
    .eq("id", problemId)
    .eq("organization_id", school)
    .eq("audience", "team")
    .is("solved_at", null)
    .maybeSingle();
  if (found.error) return { error: REFUSED.error };
  if (!found.data || !isWarningKind(found.data.kind)) return GONE;
  if (found.data.taken_at) return TAKEN;

  const what = `Pressed "I'm on it" on an early warning: ${WARNINGS[found.data.kind].name.toLowerCase()}`;
  if (!(await recordSupport(gate.access, { kind: "view", needs: "look", what }))) {
    return { error: "This could not be written to the school's record, so nothing was done. Try again." };
  }
  const { data, error } = await db
    .from("health_problems")
    .update({ taken_at: new Date().toISOString(), taken_by: gate.access.session.userId })
    .eq("id", problemId)
    .eq("organization_id", school)
    .eq("audience", "team")
    .is("solved_at", null)
    .is("taken_at", null)
    .select("id");
  if (error) {
    logger.error("could not take an early warning", { code: error.code });
    return { error: "That did not work. Try again in a minute." };
  }
  revalidatePath(routes.platformSchool(school));
  return data?.length ? { success: "The school's admins now see that you are on it." } : TAKEN;
}
