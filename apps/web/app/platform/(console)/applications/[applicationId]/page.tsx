import { notFound } from "next/navigation";
import { platformPage } from "@/lib/platform/page-guard";
import { APPLICATION_ROLES, loadApplication, loadFirstAdminInvite, personName } from "@/lib/platform/applications";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { ReadProblem } from "../../../views";
import { ApplicationView } from "../views";

export default async function ApplicationPage({ params }: { params: Promise<{ applicationId: string }> }) {
  await platformPage(APPLICATION_ROLES);
  const { applicationId } = await params;
  const db = createServiceRoleClient();
  const found = await loadApplication(db, applicationId);
  if (found.state === "not-found") notFound();
  if (found.state !== "ok") return <ReadProblem state={found.state} />;
  const [answeredBy, invite] = await Promise.all([
    personName(db, found.application.answered_by),
    loadFirstAdminInvite(db, found.application.invitation_id),
  ]);
  return <ApplicationView application={found.application} answeredBy={answeredBy} invite={invite} />;
}
