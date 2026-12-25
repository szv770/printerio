import type { QuotaBasis } from "@printio/shared";
import { listPresets } from "@/lib/print-presets-server";
import { PresetLinks } from "@/components/home/PresetLinks";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { currentPeriod, getApplicableQuotaLimit, getUsageSnapshot, usageForBasis } from "@/lib/quota";
import { routes } from "@/lib/routes";
import { ButtonLink } from "@/components/ui";
import { firstName, jobMetaLine, quotaCard, teacherEmptyText } from "@/lib/home/teacher-home";
import { jobListBucket } from "@/lib/job-progress";
import { jobActionPlan } from "@/lib/jobs/action-plan";
import { AutoRefresh } from "@/components/home/AutoRefresh";
import { HomePrompt } from "@/components/home/HomePrompt";
import { BigPrintCard } from "@/components/home/BigPrintCard";
import { QuotaLine } from "@/components/home/QuotaLine";
import { RecentJobs } from "@/components/home/RecentJobs";
import { listFeedbackCardDevices } from "@/lib/devices/setup-feedback-server";
import { PrinterStatusPill } from "@/components/home/PrinterStatusPill";
import { printerAccess, readPrinterLists } from "@/lib/printers/access";
import { homePrinterStatus } from "@/lib/printers/home-status";

const RECENT_JOBS_LIMIT = 3;

/**
 * The landing screen for staff/students (admins land on /admin). Mobile
 * first (design plan "Calm by default"): greeting + printer status pill, one big Print button, the allowance
 * line when a limit applies, and the last 3 jobs with Print again on printed ones. Reads only this person's own rows with the session client.
 */
export default async function DashboardHomePage() {
  const session = await requireSessionOrRedirect();
  if (!session.membership) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <p className="text-[var(--color-muted)]">You are not a member of any organization yet.</p>
      </main>
    );
  }

  const supabase = await createClient();
  const orgId = session.membership.organization_id;
  const now = new Date();

  const [{ data: settings }, { data: groupRows }, { data: recentJobs }, { data: profiles }, lists] = await Promise.all([
    supabase.from("organization_settings").select("quota_basis").eq("organization_id", orgId).single(),
    supabase.from("group_members").select("group_id").eq("user_id", session.userId),
    supabase
      .from("print_jobs")
      .select("id, original_file_name, status, error_message, created_at, source_pdf_pages, copies, is_test_print, files_purged_at, attempt_count, max_attempts")
      .eq("created_by", session.userId)
      .order("created_at", { ascending: false })
      .limit(RECENT_JOBS_LIMIT),
    // The printer for the status pill: the same list and order the Print page offers (default profile first). Display only.
    supabase
      .from("printer_profiles")
      .select(
        "is_default, printers!inner(id, name, organization_id, access_mode, visible_to_all, status, status_detail, status_code, last_status_at, supplies, supplies_at, tray_labels)",
      )
      .eq("printers.organization_id", orgId)
      .order("is_default", { ascending: false }),
    readPrinterLists(supabase, session.userId),
  ]);

  const basis = (settings?.quota_basis ?? "physical_sheets") as QuotaBasis;
  const ctx = {
    organizationId: orgId,
    userId: session.userId,
    role: session.membership.role,
    department: session.membership.department,
    groupIds: (groupRows ?? []).map((g) => g.group_id),
  };
  const [limit, usage, feedbackDevices, presets, { count: printedDevices }] = await Promise.all([
    getApplicableQuotaLimit(createServiceRoleClient(), ctx),
    getUsageSnapshot(supabase, orgId, session.userId, currentPeriod()),
    listFeedbackCardDevices(supabase, { userId: session.userId, organizationId: orgId }),
    listPresets(supabase, session.userId, orgId),
    supabase
      .from("member_devices")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("user_id", session.userId)
      .not("first_printed_at", "is", null),
  ]);

  // The printer this member prints to by default (the first profile they may print to, default first); none = no pill.
  const isOrgAdmin = session.membership.role === "org_admin";
  const homePrinter = (profiles ?? []).find(
    (p) => printerAccess({ accessMode: p.printers.access_mode, visibleToAll: p.printers.visible_to_all, isOrgAdmin, onList: lists.onList.has(p.printers.id) }) === "print",
  )?.printers;
  const printerStatus = homePrinter ? homePrinterStatus(homePrinter, now, isOrgAdmin) : null;

  const quota = quotaCard({ limit, used: usageForBasis(usage, basis), basis });

  const rows = (recentJobs ?? []).map((j) => {
    // Print again only on a job that printed (design plan); the job page still offers it for the other finished states.
    const again =
      j.status === "completed" &&
      jobActionPlan({
        status: j.status,
        isOwner: true,
        isTestPrint: j.is_test_print,
        filesPurged: !!j.files_purged_at,
        attemptCount: j.attempt_count,
        maxAttempts: j.max_attempts,
      }).reprint;
    const meta = jobMetaLine({ pages: j.source_pdf_pages, copies: j.copies, createdAt: j.created_at }, now);
    return {
      id: j.id,
      href: routes.job(j.id),
      name: j.original_file_name,
      status: j.status,
      errorMessage: j.error_message,
      meta: again ? `Printed · ${meta}` : meta,
      againHref: again ? routes.printAgain(j.id) : null,
    };
  });

  return (
    <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
      <AutoRefresh
        filter={`created_by=eq.${session.userId}`}
        moving={rows.some((r) => jobListBucket(r.status) === "active")}
        version={rows.map((r) => `${r.id}:${r.status}`).join()}
      />
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <h1 className="text-2xl font-bold tracking-[-0.03em]">Hi {firstName(session.profile.display_name, session.email)}</h1>
        {homePrinter && printerStatus && <PrinterStatusPill status={printerStatus} printerName={homePrinter.name} />}
      </div>
      <div className="mb-5">
        <BigPrintCard tourId="home-print-cta" />
      </div>
      {quota && <QuotaLine quota={quota} />}
      <HomePrompt
        userId={session.userId}
        feedback={feedbackDevices}
        getStarted={
          session.membership.role === "org_admin" || session.membership.role === "approver"
            ? null
            : { hasPrinted: rows.length > 0, devicePrinted: (printedDevices ?? 0) > 0, printerReady: !!homePrinter }
        }
      />
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold tracking-[-0.01em]">Last jobs</h2>
        {rows.length > 0 && (
          <ButtonLink href={routes.jobs} variant="ghost" size="sm">
            View all
          </ButtonLink>
        )}
      </div>
      <RecentJobs jobs={rows} emptyText={teacherEmptyText()} />
      {presets.length > 0 && (
        <section aria-labelledby="home-presets" className="mt-6">
          <h2 id="home-presets" className="mb-3 text-base font-bold tracking-[-0.01em]">
            Presets
          </h2>
          <PresetLinks presets={presets} />
        </section>
      )}
    </main>
  );
}
