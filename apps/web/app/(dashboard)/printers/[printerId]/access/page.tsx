import { notFound } from "next/navigation";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { checkPrinterListRights } from "@/lib/printers/list-rights";
import { PageHeader } from "@/components/ui";
import { PrinterAccessEditor } from "./PrinterAccessEditor";
import { bigJobLimit } from "@/lib/jobs/big-job";

/**
 * "Who can print" for one printer (migration 0058). Org admins: open/restricted, "others can see it", managers and the
 * list. A printer manager of THIS printer: add and remove plain members. Anyone else gets a 404 (the page does not say
 * the printer exists). Read with the service role only after that check, always scoped to the caller's organization.
 */
export default async function PrinterAccessPage({ params }: { params: Promise<{ printerId: string }> }) {
  const { printerId } = await params;
  const session = await requireSessionOrRedirect();
  if (!session.membership || !/^[0-9a-f-]{36}$/i.test(printerId)) notFound();
  const organizationId = session.membership.organization_id;
  const db = createServiceRoleClient();
  const rights = await checkPrinterListRights(db, { printerId, userId: session.userId, organizationId, role: session.membership.role });
  if (!rights) notFound();

  const [{ data: printer }, { data: list }, { data: people }] = await Promise.all([
    db.from("printers").select("id, name, access_mode, visible_to_all").eq("id", printerId).eq("organization_id", organizationId).single(),
    db.from("printer_members").select("user_id, is_manager").eq("printer_id", printerId).eq("organization_id", organizationId),
    db
      .from("organization_members")
      .select("user_id, role, profiles(display_name, email)")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .limit(1000),
  ]);
  if (!printer) notFound();
  // Big-job limits: read on their own so a missing column (migration 0063 not applied yet) never breaks this page.
  const [{ data: limits }, { data: orgSettings }] = await Promise.all([
    db.from("printers").select("big_job_bw_sheets, big_job_color_sheets").eq("id", printerId).eq("organization_id", organizationId).maybeSingle(),
    db.from("organization_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
  ]);

  const nameOf = new Map(
    (people ?? []).map((p) => {
      const prof = p.profiles as { display_name?: string | null; email?: string | null } | null;
      // A printer manager who is not an admin sees names, not everyone's email (security review L3): a member with no name
      // shows as a masked address, enough to tell people apart.
      const email = prof?.email ? (rights.isAdmin ? prof.email : maskEmail(prof.email)) : null;
      return [p.user_id, prof?.display_name || email || "Unnamed"] as const;
    }),
  );
  const onList = (list ?? []).map((r) => ({ userId: r.user_id, name: nameOf.get(r.user_id) ?? "Former member", isManager: r.is_manager }));
  const listed = new Set(onList.map((r) => r.userId));
  const others = (people ?? [])
    .filter((p) => !listed.has(p.user_id))
    .map((p) => ({ userId: p.user_id, name: nameOf.get(p.user_id) ?? "Unnamed", isAdmin: p.role === "org_admin" }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div>
      <PageHeader title={`Who can print: ${printer.name}`} description="Choose who may send jobs to this printer." />
      <PrinterAccessEditor
        printerId={printer.id}
        isAdmin={rights.isAdmin}
        accessMode={printer.access_mode === "restricted" ? "restricted" : "everyone"}
        visibleToAll={printer.visible_to_all}
        onList={onList.sort((a, b) => a.name.localeCompare(b.name))}
        others={others}
        bigJob={{
          bw: limits?.big_job_bw_sheets ?? null,
          color: limits?.big_job_color_sheets ?? null,
          orgBw: bigJobLimit(orgSettings, "bw"),
          orgColor: bigJobLimit(orgSettings, "color"),
        }}
      />
    </div>
  );
}

/** "anna.lee@school.org" -> "an***@school.org". */
function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}
