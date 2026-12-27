import { notFound } from "next/navigation";
import { platformPage } from "@/lib/platform/page-guard";
import { loadSchool } from "@/lib/platform/status";
import { protectNames } from "@/lib/platform/school-names";
import { recordSchoolView } from "@/lib/platform/record-view";
import { loadSetupProgress } from "@/lib/platform/setup-progress";
import { checkSupport } from "@/lib/platform/support-access";
import { loadSupportTech } from "@/lib/platform/support-data";
import { recordSupport } from "@/lib/platform/support-record";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { isMissingSupport, isSupportLevel, REQUEST_DAYS, SUGGESTED_LEVEL } from "@/lib/support/levels";
import { ReadProblem, SchoolView } from "../../../views";
import { SetupProgress, SupportPanel, type SupportStatus } from "./SupportPanel";
import { PauseControl } from "./pause/PauseControl";
import { loadSchoolPause } from "@/lib/platform/pause";
import { loadSchoolWarnings } from "@/lib/platform/warnings";
import { WarningsSection } from "./WarningsSection";

export default async function SchoolPage({ params }: { params: Promise<{ schoolId: string }> }) {
  const session = await platformPage();
  const { schoolId } = await params;
  const now = new Date();
  const db = createServiceRoleClient();
  const result = await loadSchool(db, schoolId, now);
  if (result.state === "not-found") notFound();
  if (result.state !== "ok") return <ReadProblem state={result.state} />;
  // No record, no page.
  if (!(await recordSchoolView(db, session, result.school.id))) return <ReadProblem state="error" />;
  const progress = await loadSetupProgress(db, result.school.id);
  const pause = session.role === "secretary" ? null : await loadSchoolPause(db, result.school.id);

  // Support access: what may be seen is loaded only after the one check says yes, on every visit.
  const gate = await checkSupport(result.school.id, "look");
  let status: SupportStatus;
  if (!gate.ok && gate.reason === "role") {
    status = { state: "not-you" };
  } else if (!gate.ok && (gate.reason === "needs-update" || gate.reason === "error")) {
    status = { state: gate.reason };
  } else {
    // The newest request of the last week: waiting, declined, or answered with a yes.
    const last = await db
      .from("support_requests")
      .select("created_at, answered_at, answer, level")
      .eq("organization_id", result.school.id)
      .gte("created_at", new Date(now.getTime() - REQUEST_DAYS * 24 * 3600_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1);
    const r = last.data?.[0];
    const request = {
      asked: r && !r.answered_at ? { at: r.created_at, level: isSupportLevel(r.level) ? r.level : SUGGESTED_LEVEL } : null,
      declinedAt: r?.answer === "declined" ? r.answered_at : null,
    };
    if (last.error) {
      status = { state: isMissingSupport(last.error) ? "needs-update" : "error" };
    } else if (!gate.ok) {
      status = { state: "off", ...request };
    } else {
      // No record, nothing shown.
      const recorded = await recordSupport(gate.access, { kind: "view", needs: "look", what: "Looked at the print servers, printers, print settings and logs" });
      status = { state: "on", level: gate.access.level, expiresAt: gate.access.expiresAt, tech: recorded ? await loadSupportTech(gate.access) : null, ...request };
    }
  }

  const warnings = await loadSchoolWarnings(db, result.school.id, now);

  return (
    <div className="flex flex-col gap-6">
      <SchoolView
        school={await protectNames(db, result.school)}
        now={now}
        warnings={<WarningsSection schoolId={result.school.id} warnings={warnings} canTake={gate.ok} />}
      />
      {pause && <PauseControl schoolId={result.school.id} pause={pause} />}
      <SetupProgress steps={progress} />
      <SupportPanel schoolId={result.school.id} status={status} now={now} />
    </div>
  );
}
