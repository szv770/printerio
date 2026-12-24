"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformRole } from "@/lib/platform/access";
import { ROLE_NAMES, TEAM_ROLES, isTeamRole } from "@/lib/platform/roles";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { describeDatabaseError } from "@/lib/action-errors";
import { checkSuperAdminDemotion, escapeLikePattern, normalizeEmail } from "@/lib/platform/super-admins";
import { routes } from "@/lib/routes";

export interface TeamActionState {
  error?: string;
  success?: string;
}

type ServiceRoleClient = ReturnType<typeof createServiceRoleClient>;

type FindProfileResult =
  | { ok: true; profile: { id: string; email: string; platform_role: string } | null }
  | { ok: false; error: string };

/** Case-insensitive exact-match lookup - see lib/platform/super-admins.ts for
 *  why this goes through `.ilike()` with escaped wildcards rather than a
 *  plain `.eq()` (profiles.email has no case-normalizing constraint). */
async function findProfileByEmail(supabase: ServiceRoleClient, rawEmail: string): Promise<FindProfileResult> {
  const normalized = normalizeEmail(rawEmail);
  if (!normalized) return { ok: false, error: "Enter an email address." };

  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, platform_role")
    .ilike("email", escapeLikePattern(normalized));
  if (error) return { ok: false, error: describeDatabaseError(error, "Couldn't look up that email.") };

  const profile = (data ?? []).find((p) => normalizeEmail(p.email) === normalized) ?? null;
  return { ok: true, profile };
}

/** Owner only. Gives a role to somebody who has none; changing a role means removing the person first. */
export async function addTeamMemberAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const session = await requirePlatformRole(["super_admin"]);
  const role = String(formData.get("role") ?? "");
  if (!isTeamRole(role)) return { error: "Choose a role." };

  const supabase = createServiceRoleClient();
  const lookup = await findProfileByEmail(supabase, String(formData.get("email") ?? ""));
  if (!lookup.ok) return { error: lookup.error };
  if (!lookup.profile) return { error: "No account with that email has signed in yet." };
  if (isTeamRole(lookup.profile.platform_role)) {
    return { error: `${lookup.profile.email} is already on the team (${ROLE_NAMES[lookup.profile.platform_role]}). Remove them first to change the role.` };
  }

  const { error: updateError } = await supabase.from("profiles").update({ platform_role: role }).eq("id", lookup.profile.id);
  if (updateError) {
    // 23514: the role is not allowed by the database yet, i.e. migration 0066 has not been applied.
    if (updateError.code === "23514") return { error: "The database needs the latest update (0066) before this role can be used." };
    return { error: describeDatabaseError(updateError, "Couldn't add that person.") };
  }

  const { error: auditError } = await supabase.from("audit_logs").insert({
    organization_id: null,
    actor_id: session.userId,
    action: "platform.team_member_added",
    target_type: "profile",
    target_id: lookup.profile.id,
    metadata: { email: lookup.profile.email, role },
  });
  if (auditError) return { error: describeDatabaseError(auditError, "Added the person, but couldn't record it in the activity log.") };

  revalidatePath(routes.platformSuperAdmins);
  return { success: `${lookup.profile.email} is now ${ROLE_NAMES[role]}.` };
}

/**
 * Owner only. Never yourself and never the last Owner (lib/platform/super-admins.ts), re-checked here against a live
 * read. The removed person loses access on their next click: the role is read for every request.
 */
export async function removeTeamMemberAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const session = await requirePlatformRole(["super_admin"]);
  const targetUserId = String(formData.get("userId") ?? "").trim();
  if (!targetUserId) return { error: "Missing account." };

  const supabase = createServiceRoleClient();
  const { data: people, error: listError } = await supabase.from("profiles").select("id, email, platform_role").in("platform_role", [...TEAM_ROLES]);
  if (listError) return { error: describeDatabaseError(listError, "Couldn't read the team.") };

  const target = (people ?? []).find((p) => p.id === targetUserId);
  if (!target) return { error: "That account is not on the team." };
  if (target.platform_role === "super_admin") {
    const guard = checkSuperAdminDemotion({
      targetUserId,
      actingUserId: session.userId,
      totalSuperAdmins: (people ?? []).filter((p) => p.platform_role === "super_admin").length,
    });
    if (!guard.allowed) return { error: guard.reason };
  }

  const { error: updateError } = await supabase.from("profiles").update({ platform_role: "user" }).eq("id", targetUserId);
  if (updateError) return { error: describeDatabaseError(updateError, "Couldn't remove that person.") };

  const { error: auditError } = await supabase.from("audit_logs").insert({
    organization_id: null,
    actor_id: session.userId,
    action: "platform.team_member_removed",
    target_type: "profile",
    target_id: targetUserId,
    metadata: { email: target.email, role: target.platform_role },
  });
  if (auditError) return { error: describeDatabaseError(auditError, "Removed the person, but couldn't record it in the activity log.") };

  revalidatePath(routes.platformSuperAdmins);
  return { success: `${target.email} can no longer open the dashboard.` };
}
