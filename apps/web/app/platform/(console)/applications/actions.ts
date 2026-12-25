"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformRole } from "@/lib/platform/access";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { describeDatabaseError } from "@/lib/action-errors";
import { APPLICATION_ID, APPLICATION_ROLES, loadApplication, schoolHasAdmin } from "@/lib/platform/applications";
import { firstAdminExpiry, newInviteCode } from "@/lib/platform/first-admin";
import { isMissingTable } from "@/lib/school-pause";
import { routes } from "@/lib/routes";

export interface ApplicationActionState {
  error?: string;
  success?: string;
}

const NEEDS_UPDATE = "The database needs the latest update (0068) first.";

/** Owner only: opens or closes /apply. */
export async function setTakingApplicationsAction(_prev: ApplicationActionState, formData: FormData): Promise<ApplicationActionState> {
  const session = await requirePlatformRole(["super_admin"]);
  const taking = formData.get("taking") === "yes";

  const db = createServiceRoleClient();
  const { error } = await db
    .from("platform_settings")
    .upsert({ id: true, taking_applications: taking, changed_at: new Date().toISOString(), changed_by: session.userId });
  if (error) return { error: isMissingTable(error) ? NEEDS_UPDATE : describeDatabaseError(error, "Couldn't change that. Try again.") };

  const { error: auditError } = await db.from("audit_logs").insert({
    organization_id: null,
    actor_id: session.userId,
    action: taking ? "platform.applications_opened" : "platform.applications_closed",
    target_type: "platform_settings",
    metadata: {},
  });
  if (auditError) return { error: describeDatabaseError(auditError, "Changed, but it could not be recorded in the activity log.") };

  revalidatePath(routes.platformApplications);
  revalidatePath(routes.home);
  return {};
}

/** Owner or Secretary: decline a new application, or take the decline back. */
export async function decideApplicationAction(_prev: ApplicationActionState, formData: FormData): Promise<ApplicationActionState> {
  const session = await requirePlatformRole(APPLICATION_ROLES);
  const id = String(formData.get("applicationId") ?? "");
  const decision = String(formData.get("decision") ?? "");
  if (!APPLICATION_ID.test(id) || (decision !== "decline" && decision !== "undo")) return { error: "That did not work. Load the page again." };
  const declining = decision === "decline";

  const db = createServiceRoleClient();
  // Only from the state the button was shown for, so two people cannot cross each other.
  const { data, error } = await db
    .from("school_applications")
    .update(
      declining
        ? { status: "declined", answered_at: new Date().toISOString(), answered_by: session.userId }
        : { status: "new", answered_at: null, answered_by: null },
    )
    .eq("id", id)
    .eq("status", declining ? "new" : "declined")
    .select("id");
  if (error) return { error: isMissingTable(error) ? NEEDS_UPDATE : describeDatabaseError(error, "Couldn't save that. Try again.") };
  revalidatePath(routes.platform, "layout");
  if (!data || data.length === 0) return { error: "Somebody else answered this one. The page now shows what they did." };

  const { error: auditError } = await db.from("audit_logs").insert({
    organization_id: null,
    actor_id: session.userId,
    action: declining ? "platform.application_declined" : "platform.application_decline_undone",
    target_type: "school_application",
    target_id: id,
    metadata: {},
  });
  if (auditError) return { error: describeDatabaseError(auditError, "Saved, but it could not be recorded in the activity log.") };
  return {};
}

/** Owner or Secretary: the team's private note. */
export async function saveTeamNoteAction(_prev: ApplicationActionState, formData: FormData): Promise<ApplicationActionState> {
  await requirePlatformRole(APPLICATION_ROLES);
  const id = String(formData.get("applicationId") ?? "");
  if (!APPLICATION_ID.test(id)) return { error: "That application was not found." };
  const note = String(formData.get("note") ?? "").replace(/\r\n?/g, "\n").trim();
  if (note.length > 2000) return { error: "Keep the note under 2000 letters." };

  const db = createServiceRoleClient();
  const { error } = await db.from("school_applications").update({ team_note: note || null }).eq("id", id);
  if (error) return { error: isMissingTable(error) ? NEEDS_UPDATE : describeDatabaseError(error, "Couldn't save the note. Try again.") };
  revalidatePath(routes.platformApplication(id));
  return { success: "Saved." };
}

/** Owner or Secretary: a fresh invite when the first one ran out before the school's admin used it. */
export async function newFirstAdminInviteAction(_prev: ApplicationActionState, formData: FormData): Promise<ApplicationActionState> {
  const session = await requirePlatformRole(APPLICATION_ROLES);
  const id = String(formData.get("applicationId") ?? "");
  const db = createServiceRoleClient();
  const found = await loadApplication(db, id);
  if (found.state !== "ok" || !found.application.organization_id) return { error: "That application has no school." };
  const organizationId = found.application.organization_id;

  const hasAdmin = await schoolHasAdmin(db, organizationId);
  if (hasAdmin === null) return { error: "Couldn't check the school. Try again." };
  if (hasAdmin) return { error: "This school already has an admin. They invite people from inside the school." };

  const invitation = await db
    .from("organization_invitations")
    .insert({
      organization_id: organizationId,
      code: newInviteCode(),
      email: found.application.email,
      role: "org_admin",
      max_uses: 1,
      expires_at: firstAdminExpiry(),
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (invitation.error) return { error: describeDatabaseError(invitation.error, "Couldn't make a new link. Try again.") };
  const { error } = await db.from("school_applications").update({ invitation_id: invitation.data.id }).eq("id", id);
  if (error) return { error: describeDatabaseError(error, "Couldn't save the new link. Try again.") };
  await db.from("audit_logs").insert({
    organization_id: organizationId,
    actor_id: session.userId,
    action: "platform.first_admin_invite_made",
    target_type: "organization_invitations",
    target_id: invitation.data.id,
    metadata: {},
  });
  revalidatePath(routes.platformApplication(id));
  return { success: "New link made." };
}
