import { platformPage } from "@/lib/platform/page-guard";
import { loadOverview } from "@/lib/platform/status";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { ReadProblem, SchoolsView } from "../views";

export default async function AllSchoolsPage() {
  await platformPage();
  const now = new Date();
  // Service role: every school at once. The check above is what makes that safe.
  const result = await loadOverview(createServiceRoleClient(), now);
  if (result.state !== "ok") return <ReadProblem state={result.state} />;
  return <SchoolsView schools={result.schools} now={now} />;
}
