import Link from "next/link";
import { platformPage } from "@/lib/platform/page-guard";
import { APPLICATION_ROLES, loadApplication } from "@/lib/platform/applications";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { routes } from "@/lib/routes";
import { Card, PageHeader } from "@/components/ui";
import { CreateOrganizationForm } from "./CreateOrganizationForm";

export default async function NewOrganizationPage({ searchParams }: { searchParams: Promise<{ application?: string | string[] }> }) {
  await platformPage(APPLICATION_ROLES);
  const { application } = await searchParams;
  const id = typeof application === "string" ? application : "";
  const found = id ? await loadApplication(createServiceRoleClient(), id) : null;

  if (found && (found.state !== "ok" || found.application.status !== "new")) {
    return (
      <Card>
        <p className="font-medium">
          {found.state === "needs-update"
            ? "The database needs an update first"
            : found.state === "ok"
              ? "This application has already been answered"
              : "That application could not be opened"}
        </p>
        <p className="mt-2">
          <Link href={id && found.state === "ok" ? routes.platformApplication(id) : routes.platformApplications} className="inline-block py-2 underline">
            {found.state === "ok" ? "Open the application" : "Back to applications"}
          </Link>
        </p>
      </Card>
    );
  }
  const from = found?.state === "ok" ? found.application : null;

  return (
    <div>
      <PageHeader
        title="Add a school"
        description={
          from
            ? "Check what they wrote, pick the time zone, then create the school. You get an invite link to send to the first admin."
            : "Creates the school with its default settings, and an invite link for its first admin."
        }
      />
      <CreateOrganizationForm
        application={from ? { id: from.id, schoolName: from.school_name, contactName: from.contact_name, email: from.email } : undefined}
      />
    </div>
  );
}
