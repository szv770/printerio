"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { checkDisplayName, needsWelcome } from "@/lib/auth/welcome";
import { ensureMemberUserCode } from "@/lib/jobs/ensure-user-code";
import { describeDatabaseError } from "@/lib/action-errors";
import { logger } from "@/lib/logger";
import { routes } from "@/lib/routes";

export interface WelcomeState {
  error?: string;
}

/** Saves the new member's display name, then makes their print code from it. The code is what marks this step as done. */
export async function saveWelcomeNameAction(_prev: WelcomeState, formData: FormData): Promise<WelcomeState> {
  const session = await requireSessionOrRedirect();
  const { membership } = session;
  if (!membership || !needsWelcome(membership)) redirect(routes.start);

  const name = checkDisplayName(formData.get("displayName"));
  if (!name.ok) return { error: name.error };

  const { error } = await (await createClient()).from("profiles").update({ display_name: name.value }).eq("id", session.userId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save your name.") };

  try {
    await ensureMemberUserCode(createServiceRoleClient(), {
      organizationId: membership.organization_id,
      userId: session.userId,
      displayName: name.value,
      email: session.email,
    });
  } catch (e) {
    logger.error("could not assign a user code", { userId: session.userId, error: e instanceof Error ? e.message : String(e) });
    return { error: "Your name was saved, but something else went wrong. Press Continue again." };
  }
  redirect(routes.start);
}
