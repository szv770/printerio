import { platformPage } from "@/lib/platform/page-guard";
import { PageHeader } from "@/components/ui";
import { CreateOrganizationForm } from "./CreateOrganizationForm";

export default async function NewOrganizationPage() {
  await platformPage(["super_admin"]);

  return (
    <div>
      <PageHeader
        title="Add a school"
        description="Creates the school with its default settings. It has no admin yet: inviting the first admin from here is not built."
      />
      <CreateOrganizationForm />
    </div>
  );
}
