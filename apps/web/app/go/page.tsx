import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { needsWelcome } from "@/lib/auth/welcome";
import { routes } from "@/lib/routes";
import { isTeamRole } from "@/lib/platform/roles";

// "Take me to my own home" - the role-based redirect that used to live at "/". The public home page is at "/" now and is
// shown to everyone, so everything that means "send this person to their home" (after sign-in, the logo, a refused
// page) points here instead.
export const dynamic = "force-dynamic";

export default async function GoPage() {
  const session = await getCurrentSession();
  if (!session) redirect(routes.login);
  // A developer or secretary may belong to no school: their home is the dashboard.
  if (!session.membership) redirect(isTeamRole(session.profile?.platform_role) ? routes.platform : routes.noAccess);
  if (needsWelcome(session.membership)) redirect(routes.welcome);
  if (session.membership.role === "org_admin" || session.membership.role === "approver") redirect(routes.admin);
  redirect(routes.dashboard);
}
