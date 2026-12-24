import { notFound } from "next/navigation";
import { platformPage } from "@/lib/platform/page-guard";
import { loadSchool } from "@/lib/platform/status";
import { recordSchoolView } from "@/lib/platform/record-view";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { ReadProblem, SchoolView } from "../../../views";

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
  return <SchoolView school={result.school} now={now} />;
}
