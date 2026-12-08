import { Info } from "lucide-react";
import { EmptyState, PageHeader, ResponsiveTable, Tabs, type TableColumn } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { requireOrgRole } from "@/lib/auth/session";
import { REPORT_ROW_LIMIT } from "@/lib/admin/reports-view";
import { reportTabs } from "@/lib/admin/tabs";
import { formatDollars } from "@/lib/printers/access";
import {
  aggregatePrinterBilling,
  BILLED_STATUSES,
  parsePeriod,
  periodBounds,
  periodOf,
  type BillingRow,
} from "@/lib/printer-billing";
import { routes } from "@/lib/routes";
import { ExportCsvButton } from "../ExportCsvButton";

/**
 * Pages per member per month for one printer (built for the Shluchim office printer, whose owner pays for it).
 * Admins only. Numbers are the jobs' own estimates, not the printer's counter.
 */
export default async function PrinterBillingPage({
  searchParams,
}: {
  searchParams: Promise<{ printer?: string | string[]; month?: string | string[] }>;
}) {
  const session = await requireOrgRole(["org_admin"]);
  const supabase = await createClient();
  const orgId = session.membership.organization_id;
  const params = await searchParams;

  const { data: printerRows } = await supabase
    .from("printers")
    .select("id, name, restricted")
    .eq("organization_id", orgId)
    .order("restricted", { ascending: false })
    .order("name");
  const printers = printerRows ?? [];
  const wanted = Array.isArray(params.printer) ? params.printer[0] : params.printer;
  const printer = printers.find((p) => p.id === wanted) ?? printers[0];
  const period = parsePeriod(params.month, periodOf(new Date()));
  const { start, end } = periodBounds(period);

  let rows: BillingRow[] = [];
  let truncated = false;
  if (printer) {
    const [{ data: jobRows }, { data: members }] = await Promise.all([
      supabase
        .from("print_jobs")
        .select("created_by, color_mode, status, estimated_printed_sides, estimated_cost_cents, created_at")
        .eq("organization_id", orgId)
        .eq("printer_id", printer.id)
        .eq("is_test_print", false)
        .in("status", [...BILLED_STATUSES])
        .gte("created_at", start)
        .lt("created_at", end)
        .order("created_at", { ascending: false })
        .limit(REPORT_ROW_LIMIT),
      supabase.from("organization_members").select("user_id, profiles(email, display_name)").eq("organization_id", orgId),
    ]);
    const labelByUser = new Map(
      (members ?? []).map((m) => [m.user_id, m.profiles?.display_name ?? m.profiles?.email ?? m.user_id]),
    );
    truncated = (jobRows ?? []).length >= REPORT_ROW_LIMIT;
    rows = aggregatePrinterBilling(
      (jobRows ?? []).map((j) => ({
        createdBy: j.created_by,
        colorMode: j.color_mode,
        status: j.status,
        estimatedPrintedSides: j.estimated_printed_sides,
        estimatedCostCents: j.estimated_cost_cents,
        createdAt: j.created_at,
      })),
      period,
      (id) => labelByUser.get(id) ?? id,
    );
  }

  const cost = (c: number | null) => (c === null ? "-" : formatDollars(c));
  const columns: TableColumn<BillingRow>[] = [
    { header: "Person", primary: true, cell: (r) => r.label },
    { header: "Colour sides", align: "right", cell: (r) => r.colorSides },
    { header: "B&W sides", align: "right", cell: (r) => r.bwSides },
    { header: "Jobs", align: "right", hideOnPhone: true, cell: (r) => r.jobs },
    { header: "About", align: "right", cell: (r) => cost(r.costCents) },
  ];
  const totalCents = rows.reduce<number | null>((s, r) => (r.costCents === null ? s : (s ?? 0) + r.costCents), null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Reports" description="Pages per person on one printer, for billing." />
      <Tabs label="Reports" items={reportTabs("billing", true)} />

      <form method="get" action={routes.adminPrinterBilling} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Printer
          <select name="printer" defaultValue={printer?.id} className="min-h-11 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3">
            {printers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Month
          <input type="month" name="month" defaultValue={period} className="min-h-11 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3" />
        </label>
        <button type="submit" className="min-h-11 rounded-md bg-[var(--color-primary)] px-4 text-sm font-medium text-white">
          Show
        </button>
      </form>

      {!printer || rows.length === 0 ? (
        <EmptyState icon={Info} message="Nothing printed on this printer in this month." />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-[var(--color-muted)]">
              {printer.name}, {period}. Estimates from each job, not the printer&apos;s counter.
              {totalCents !== null && ` Total about ${formatDollars(totalCents)}.`}
            </p>
            <ExportCsvButton
              columns={["Person", "Month", "Colour sides", "B&W sides", "Jobs", "Estimated cost (USD)"]}
              rows={rows.map((r) => [
                r.label,
                period,
                String(r.colorSides),
                String(r.bwSides),
                String(r.jobs),
                r.costCents === null ? "" : (r.costCents / 100).toFixed(2),
              ])}
              filename={`printer-billing-${period}.csv`}
            />
          </div>
          <ResponsiveTable columns={columns} rows={rows} rowKey={(r) => r.userId} caption={`${printer.name} by person`} />
          {truncated && (
            <p role="status" className="text-[13px] text-[var(--color-warning-ink)]">
              Only the newest {REPORT_ROW_LIMIT} jobs are counted.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
