import { platformPage } from "@/lib/platform/page-guard";
import { loadOverview } from "@/lib/platform/status";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { APPLICATION_ROLES, countNewApplications } from "@/lib/platform/applications";
import { loadPausedSchools } from "@/lib/platform/pause";
import { loadOpenTeamProblems, loadWatch } from "@/lib/platform/warnings";
import { ReadProblem, SchoolsView } from "../views";

export default async function AllSchoolsPage() {
  const session = await platformPage();
  const now = new Date();
  // Service role: every school at once. The check above is what makes that safe.
  const db = createServiceRoleClient();
  const result = await loadOverview(db, now);
  if (result.state !== "ok") return <ReadProblem state={result.state} />;
  const seesApplications = (APPLICATION_ROLES as readonly string[]).includes(session.role);
  const [waiting, paused] = await Promise.all([seesApplications ? countNewApplications(db) : 0, loadPausedSchools(db)]);
  const [watch, warnings] = await Promise.all([loadWatch(db, now), loadOpenTeamProblems(db, paused)]);
  return <SchoolsView schools={result.schools} now={now} waiting={waiting} paused={paused} watch={watch} warnings={warnings} />;
}
