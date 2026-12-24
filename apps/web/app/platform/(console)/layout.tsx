import { platformPage } from "@/lib/platform/page-guard";
import { PlatformFrame } from "../PlatformFrame";

/**
 * Shell of the platform dashboard - deliberately a sibling of app/admin: /admin is one school (requireOrgRole),
 * /platform is every school. This check is only for the frame: every page and action under here checks again itself.
 */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const session = await platformPage();
  return <PlatformFrame role={session.role}>{children}</PlatformFrame>;
}
