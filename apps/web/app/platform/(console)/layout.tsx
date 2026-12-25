import { platformPage } from "@/lib/platform/page-guard";
import { APPLICATION_ROLES, countNewApplications } from "@/lib/platform/applications";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { PlatformFrame } from "../PlatformFrame";

/**
 * Shell of the platform dashboard - deliberately a sibling of app/admin: /admin is one school (requireOrgRole),
 * /platform is every school. This check is only for the frame: every page and action under here checks again itself.
 */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const session = await platformPage();
  const applications = (APPLICATION_ROLES as readonly string[]).includes(session.role)
    ? await countNewApplications(createServiceRoleClient())
    : 0;
  return (
    <PlatformFrame role={session.role} newApplications={applications}>
      {children}
    </PlatformFrame>
  );
}
