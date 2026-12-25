import { Card } from "@/components/ui";
import { platformPage } from "@/lib/platform/page-guard";
import { checkSupport, REFUSED } from "@/lib/platform/support-access";
import { loadSupportPeople } from "@/lib/platform/support-data";
import { recordSupport } from "@/lib/platform/support-record";
import { PeopleView } from "../PeopleView";

export default async function SupportPeoplePage({ params }: { params: Promise<{ schoolId: string }> }) {
  await platformPage();
  const { schoolId } = await params;
  const gate = await checkSupport(schoolId, "full");
  const problem = (message: string) => (
    <Card>
      <p className="text-sm">{message}</p>
    </Card>
  );
  if (!gate.ok) return problem(REFUSED[gate.reason]);
  // No record, no page.
  if (!(await recordSupport(gate.access, { kind: "view", needs: "full", what: "Looked at your people and the job list with document names" }))) {
    return problem("This could not be written to the school's record, so nothing is shown.");
  }
  const data = await loadSupportPeople(gate.access);
  if (!data) return problem("This could not be loaded. Try again in a minute.");
  return <PeopleView schoolId={gate.access.organizationId} people={data.people} jobs={data.jobs} />;
}
