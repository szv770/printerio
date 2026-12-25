"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformRole } from "@/lib/platform/access";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { describeDatabaseError } from "@/lib/action-errors";
import { parseAllowedDomainsInput } from "@/lib/auth/domains";
import { parseOrganizationInput } from "@/lib/platform/organizations";
import { APPLICATION_ID, APPLICATION_ROLES, loadFirstAdminInvite } from "@/lib/platform/applications";
import { firstAdminExpiry, isTimeZone, newInviteCode } from "@/lib/platform/first-admin";
import { EMAIL_PATTERN } from "@/lib/apply/form";
import { routes } from "@/lib/routes";

export interface CreateOrganizationActionState {
  error?: string;
  success?: string;
  /** The first admin's invite, to hand over (there is no email sending). */
  invite?: { code: string; email: string; schoolName: string; contactName?: string };
}

/**
 * Owner or Secretary. Creates the school (organizations + organization_settings, the pair lib/auth/bootstrap.ts also
 * creates) and, when an email is given, the first admin's invite. Never a membership: the platform team does not
 * become a member of a school by creating it.
 *
 * From an application (applicationId), everything happens in one database transaction
 * (create_school_from_application, 0068), so one application makes at most one school, however many clicks or people.
 *
 * Service-role client throughout: organizations has no insert policy for signed-in users at all.
 */
export async function createOrganizationAction(
  _prev: CreateOrganizationActionState,
  formData: FormData,
): Promise<CreateOrganizationActionState> {
  const session = await requirePlatformRole(APPLICATION_ROLES);

  const parsed = parseOrganizationInput(String(formData.get("name") ?? ""), String(formData.get("slug") ?? ""));
  if ("field" in parsed) return { error: parsed.message };

  const { domains, invalid } = parseAllowedDomainsInput(String(formData.get("allowedDomains") ?? ""));
  if (invalid.length > 0) {
    return {
      error: `Enter bare domains only (e.g. "lecfl.com"), not an email or URL. Couldn't parse: ${invalid.join(", ")}`,
    };
  }

  const timezone = String(formData.get("timezone") ?? "").trim();
  if (timezone && !isTimeZone(timezone)) return { error: "Choose a time zone from the list." };
  const adminEmail = String(formData.get("adminEmail") ?? "").trim().toLowerCase();
  if (adminEmail && (adminEmail.length > 254 || !EMAIL_PATTERN.test(adminEmail))) {
    return { error: "The first admin's email does not look like an email address." };
  }
  const applicationId = String(formData.get("applicationId") ?? "");

  const supabase = createServiceRoleClient();
  const slugTaken = "That short name is already in use - choose a different one.";

  if (applicationId) {
    if (!APPLICATION_ID.test(applicationId)) return { error: "That application was not found." };
    if (!timezone) return { error: "Choose a time zone from the list." };
    if (!adminEmail) return { error: "Enter the first admin's email." };

    const code = newInviteCode();
    const { data, error } = await supabase.rpc("create_school_from_application", {
      p_application_id: applicationId,
      p_name: parsed.name,
      p_slug: parsed.slug,
      p_domains: domains,
      p_timezone: timezone,
      p_admin_email: adminEmail,
      p_code: code,
      p_expires_at: firstAdminExpiry(),
      p_actor: session.userId,
    });
    if (error) {
      // PGRST202 / 42883: the function is not there, so 0068 has not been applied.
      if (error.code === "PGRST202" || error.code === "42883") return { error: "The database needs the latest update (0068) first." };
      if (error.code === "23505") return { error: describeDatabaseError(error, `${slugTaken} Nothing was created.`) };
      return { error: describeDatabaseError(error, "Couldn't create the school. Nothing was created, so it is safe to try again.") };
    }
    const result = data as { state: string; organization_id?: string } | null;
    revalidatePath(routes.platform, "layout");
    if (result?.state === "created") {
      return { success: `Created ${parsed.name}.`, invite: { code, email: adminEmail, schoolName: parsed.name } };
    }
    if (result?.state === "exists") {
      // A second click, or a second person: hand back what was already made.
      const row = await supabase.from("school_applications").select("invitation_id, school_name").eq("id", applicationId).maybeSingle();
      const invite = await loadFirstAdminInvite(supabase, row.data?.invitation_id ?? null);
      return {
        success: "This school was already created from this application. Nothing new was made.",
        ...(invite ? { invite: { code: invite.code, email: invite.email, schoolName: row.data?.school_name ?? parsed.name } } : {}),
      };
    }
    if (result?.state === "declined") return { error: "This application was declined. Undo that first, then approve it." };
    if (result?.state === "gone") return { error: "This application was already approved, and that school has since been removed." };
    return { error: "That application was not found." };
  }

  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .insert({ name: parsed.name, slug: parsed.slug, allowed_domains: domains })
    .select("id, name")
    .single();
  if (orgError) {
    return { error: describeDatabaseError(orgError, orgError.code === "23505" ? slugTaken : "Couldn't create the school.") };
  }

  const { error: settingsError } = await supabase
    .from("organization_settings")
    .insert({ organization_id: org.id, ...(timezone ? { timezone } : {}) });
  if (settingsError) {
    // A school with no settings row is half-created, and it holds the short name. Nothing references it yet, so undo
    // it and let the person try again.
    const { error: cleanupError } = await supabase.from("organizations").delete().eq("id", org.id);
    if (cleanupError) {
      return {
        error: describeDatabaseError(
          settingsError,
          `Couldn't finish setting up "${parsed.name}", and couldn't remove the half-made school either - it still exists with the short name "${parsed.slug}". Remove it in Supabase before trying again.`,
        ),
      };
    }
    return { error: describeDatabaseError(settingsError, "Couldn't finish setting up the school, so nothing was created. Try again.") };
  }

  const { error: auditError } = await supabase.from("audit_logs").insert({
    organization_id: org.id,
    actor_id: session.userId,
    action: "platform.organization_created",
    target_type: "organization",
    target_id: org.id,
    metadata: { name: parsed.name, slug: parsed.slug, allowed_domains: domains },
  });
  if (auditError) {
    return { error: describeDatabaseError(auditError, "Created the school, but couldn't record it in the activity log.") };
  }

  revalidatePath(routes.platform, "layout");
  if (!adminEmail) return { success: `Created ${org.name}. It has no admin yet.` };

  const code = newInviteCode();
  const { error: inviteError } = await supabase.from("organization_invitations").insert({
    organization_id: org.id,
    code,
    email: adminEmail,
    role: "org_admin",
    max_uses: 1,
    expires_at: firstAdminExpiry(),
    created_by: session.userId,
  });
  // The school exists, so trying the form again would fail on the short name: say exactly where things stand.
  if (inviteError) {
    return { error: describeDatabaseError(inviteError, `Created ${org.name}, but the first admin's invite could not be made. Do not add the school again.`) };
  }
  return { success: `Created ${org.name}.`, invite: { code, email: adminEmail, schoolName: org.name } };
}
