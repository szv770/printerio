import { platformPage } from "@/lib/platform/page-guard";
import { APPLICATION_ROLES, loadApplications } from "@/lib/platform/applications";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { ReadProblem } from "../../views";
import { ApplicationsView } from "./views";

export default async function ApplicationsPage() {
  const session = await platformPage(APPLICATION_ROLES);
  const result = await loadApplications(createServiceRoleClient());
  if (result.state !== "ok") return <ReadProblem state={result.state} />;
  return <ApplicationsView applications={result.applications} taking={result.taking} isOwner={session.role === "super_admin"} now={new Date()} />;
}
