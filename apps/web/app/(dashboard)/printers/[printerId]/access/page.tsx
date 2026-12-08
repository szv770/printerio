import { notFound } from "next/navigation";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { isPrinterManager } from "@/lib/printers/access";
import { Button, Card, FieldLabel, PageHeader, Select } from "@/components/ui";
import { addPrinterMemberAction, removePrinterMemberAction } from "./actions";

/**
 * Who may use a restricted printer (migration 0058). For an org admin and for the printer's own managers only (a manager
 * has no other admin rights: this page and the plain members of this one printer). Names are read with the service role
 * after the check below, because a manager who is not an admin cannot read other people's profiles through RLS.
 */
export default async function PrinterAccessPage({ params }: { params: Promise<{ printerId: string }> }) {
  const { printerId } = await params;
  const session = await requireSessionOrRedirect();
  if (!session.membership) notFound();
  const orgId = session.membership.organization_id;
  const service = createServiceRoleClient();
  const { data: printer } = await service.from("printers").select("id, name, organization_id, restricted").eq("id", printerId).maybeSingle();
  if (!printer || printer.organization_id !== orgId) notFound();
  const isAdmin = session.membership.role === "org_admin";
  if (!isAdmin && !(await isPrinterManager(service, { printerId, userId: session.userId, organizationId: orgId }))) notFound();

  const [{ data: access }, { data: members }] = await Promise.all([
    service.from("printer_access").select("user_id, role").eq("printer_id", printerId).eq("organization_id", orgId),
    service.from("organization_members").select("user_id, profiles(display_name, email)").eq("organization_id", orgId).eq("status", "active"),
  ]);
  const nameOf = new Map((members ?? []).map((m) => [m.user_id, m.profiles?.display_name || m.profiles?.email || "Unknown"]));
  const listed = (access ?? []).map((a) => ({ ...a, name: nameOf.get(a.user_id) ?? "Former member" })).sort((a, b) => a.name.localeCompare(b.name));
  const listedIds = new Set(listed.map((a) => a.user_id));
  const addable = (members ?? [])
    .filter((m) => !listedIds.has(m.user_id))
    .map((m) => ({ id: m.user_id, name: nameOf.get(m.user_id) ?? "Unknown" }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
      <PageHeader title={`Who can use the ${printer.name}`} description="Only the people on this list see this printer and can print to it." />
      {!printer.restricted && (
        <p className="mb-4 rounded-xl bg-[var(--color-warning-soft)] p-3 text-sm text-[var(--color-warning-ink)]">
          This printer is not limited yet, so everyone in the school can use it. {isAdmin ? "Turn on \"Only chosen people\" for it in Admin > Printers." : "Ask an administrator to limit it."}
        </p>
      )}
      <Card className="mb-4 flex flex-col gap-2">
        {listed.length === 0 && <p className="text-sm text-[var(--color-muted)]">Nobody is on the list yet.</p>}
        {listed.map((a) => (
          <div key={a.user_id} className="flex items-center justify-between gap-3 text-sm">
            <span>
              {a.name}
              {a.role === "manager" && <span className="ml-2 rounded-full bg-[var(--color-surface-2)] px-2 py-0.5 text-xs">manages the list</span>}
            </span>
            {(isAdmin || a.role === "member") && (
              <form action={removePrinterMemberAction}>
                <input type="hidden" name="printerId" value={printerId} />
                <input type="hidden" name="userId" value={a.user_id} />
                <Button type="submit" variant="secondary" size="sm">
                  Remove
                </Button>
              </form>
            )}
          </div>
        ))}
      </Card>
      <Card>
        <form action={addPrinterMemberAction} className="flex flex-col gap-3">
          <input type="hidden" name="printerId" value={printerId} />
          <div>
            <FieldLabel htmlFor="userId">Add a person</FieldLabel>
            <Select id="userId" name="userId" required defaultValue="">
              <option value="" disabled>
                Choose a person
              </option>
              {addable.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </div>
          {isAdmin && (
            <div>
              <FieldLabel htmlFor="role">Can they change this list?</FieldLabel>
              <Select id="role" name="role" defaultValue="member">
                <option value="member">No, they can only print</option>
                <option value="manager">Yes, they manage the list (and can print)</option>
              </Select>
            </div>
          )}
          <Button type="submit">Add</Button>
        </form>
      </Card>
    </main>
  );
}
