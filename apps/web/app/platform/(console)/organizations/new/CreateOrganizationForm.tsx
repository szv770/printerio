"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Building2 } from "lucide-react";
import { Button, Input, Select, Textarea, FieldLabel, FormError, FormSuccess, Card } from "@/components/ui";
import { routes } from "@/lib/routes";
import { createOrganizationAction, type CreateOrganizationActionState } from "./actions";
import { FirstAdminInviteCard } from "./FirstAdminInviteCard";

// A "use server" file may only export async functions, so this trivial seed
// value for useActionState lives here instead of alongside the action.
const initialCreateOrganizationActionState: CreateOrganizationActionState = {};

export interface FromApplication {
  id: string;
  schoolName: string;
  contactName: string;
  email: string;
}

const DEFAULT_ZONE = "America/New_York";

function timeZones(): string[] {
  const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  return all.includes(DEFAULT_ZONE) ? all : [DEFAULT_ZONE, ...all];
}

export function CreateOrganizationForm({ application }: { application?: FromApplication }) {
  const [state, formAction, pending] = useActionState(createOrganizationAction, initialCreateOrganizationActionState);
  // Controlled, so a refused send keeps what was typed (a form is cleared after its action).
  const [values, setValues] = useState({
    name: application?.schoolName ?? "",
    adminEmail: application?.email ?? "",
    timezone: DEFAULT_ZONE,
    slug: "",
    allowedDomains: "",
  });
  const field = (name: keyof typeof values) => ({
    id: name,
    name,
    value: values[name],
    onChange: (event: { target: { value: string } }) => setValues((v) => ({ ...v, [name]: event.target.value })),
  });

  if (state.invite) {
    return (
      <div className="flex max-w-lg flex-col gap-4">
        <FormSuccess message={state.success} />
        <FirstAdminInviteCard {...state.invite} contactName={application?.contactName} />
        <Link href={application ? routes.platformApplications : routes.platform} className="inline-block py-2 text-sm underline">
          {application ? "Back to applications" : "Back to all schools"}
        </Link>
      </div>
    );
  }

  return (
    <Card className="max-w-lg">
      <div className="mb-3 flex items-center gap-2">
        <Building2 className="h-4 w-4 text-[var(--color-muted)]" />
        <h2 className="text-sm font-semibold">New school</h2>
      </div>
      <form action={formAction} className="flex flex-col gap-4">
        {application && <input type="hidden" name="applicationId" value={application.id} />}
        <div>
          <FieldLabel htmlFor="name">Name</FieldLabel>
          <Input {...field("name")} required maxLength={200} placeholder="Lincoln Elementary" />
        </div>
        <div>
          <FieldLabel htmlFor="adminEmail" hint={application ? undefined : "optional"}>
            First admin&apos;s email
          </FieldLabel>
          <Input {...field("adminEmail")} type="email" required={!!application} maxLength={254} placeholder="office@school.org" />
        </div>
        <div>
          <FieldLabel htmlFor="timezone">Time zone</FieldLabel>
          <Select {...field("timezone")}>
            {timeZones().map((zone) => (
              <option key={zone} value={zone}>
                {zone.replace(/_/g, " ")}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="slug" hint="optional, made from the name">
            Short name
          </FieldLabel>
          <Input {...field("slug")} maxLength={100} placeholder="lincoln-elementary" />
        </div>
        <div>
          <FieldLabel htmlFor="allowedDomains" hint="optional">
            Allowed sign-in domains
          </FieldLabel>
          <Textarea {...field("allowedDomains")} rows={2} placeholder={"lincoln.k12.oh.us"} />
        </div>
        <FormError message={state.error} />
        <FormSuccess message={state.success} />
        <div>
          <Button type="submit" pending={pending} pendingLabel="Creating...">
            Create school
          </Button>
        </div>
      </form>
    </Card>
  );
}
