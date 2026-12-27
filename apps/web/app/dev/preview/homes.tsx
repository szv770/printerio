import { AdminFrame } from "@/components/shell/AdminFrame";
import { MemberHeader } from "@/components/shell/MemberHeader";
import { ButtonLink, PageHeader } from "@/components/ui";
import { InstallCard } from "@/components/pwa/InstallCard";
import { BigPrintCard } from "@/components/home/BigPrintCard";
import { NeedsAttention } from "@/components/home/NeedsAttention";
import { RightNow } from "@/components/home/RightNow";
import { RecentJobs, type RecentJobRow } from "@/components/home/RecentJobs";
import { SetupCardView } from "@/components/home/SetupCardView";
import { QuotaLine } from "@/components/home/QuotaLine";
import { PrinterStatusPill } from "@/components/home/PrinterStatusPill";
import { EarlyWarnings } from "@/components/home/EarlyWarnings";
import { adminWarnings, type WarningRow } from "@/lib/health/warnings";
import { setupChecklist } from "@/lib/admin-setup-checklist";
import { buildAttentionItems, buildRightNow } from "@/lib/home/admin-home";
import { quotaCard, teacherEmptyText } from "@/lib/home/teacher-home";

/** The two home screens fed with hard-coded sample data (dev preview only): same components and logic as the real pages. */

const USER = { name: "Dana Kaplan", email: "dana@lecfl.com", roleLabel: "Admin" };
const NOW = new Date("2026-03-10T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

const RECENT: RecentJobRow[] = [
  { id: "1", href: "/jobs", name: "Grade 7 science quiz - unit 4 (final).pdf", status: "printing", meta: "12 pages · 28 copies · 3 min ago" },
  { id: "2", href: "/jobs", name: "Parent letter.pdf", status: "pending_approval", meta: "2 pages · 120 copies · 40 min ago" },
  { id: "3", href: "/jobs", name: "Field trip permission slip.pdf", status: "completed", meta: "1 page · 30 copies · 5 h ago" },
];

/** Member home: a printed job offers Print again in place of its status word. */
const MEMBER_RECENT: RecentJobRow[] = RECENT.map((r) => (r.status === "completed" ? { ...r, meta: `Printed · ${r.meta}`, againHref: "/print" } : r));

const AGENTS = [{ id: "a1", name: "Front office PC", lastSeenAt: ago(0.4) }];
const PRINTERS = [
  { id: "p1", name: "Main office", status: "online" },
  { id: "p2", name: "Teachers room", status: "online" },
  { id: "p3", name: "Library", status: "offline" },
];

const warning = (id: string, over: Partial<WarningRow>): WarningRow => ({
  id, kind: "server_offline", audience: "team", opened_at: ago(90), last_seen_at: ago(2), solved_at: null, told_at: ago(60), solved_told_at: null, taken_at: null, ...over,
});
const WARNING_ROWS: Record<string, WarningRow[]> = {
  told: [warning("w1", {}), warning("w2", { kind: "update_failed", told_at: null }), warning("w3", { kind: "jobs_stuck", audience: "school" })],
  taken: [warning("w4", { taken_at: ago(5) }), warning("w5", { kind: "server_restarting", audience: "school" }), warning("w6", { kind: "jobs_failing", solved_at: ago(20) })],
  school: [warning("w7", { kind: "update_failed", audience: "school" }), warning("w8", { kind: "server_restarting", audience: "school" })],
  solved: [warning("w9", { solved_at: ago(30) })],
};

export function AdminHomeSection({ variant = "busy", warnings }: { variant?: "busy" | "clear" | "setup"; warnings?: string }) {
  const busy = variant === "busy";
  const attention = buildAttentionItems({
    now: NOW,
    pendingApprovals: busy ? { count: 3, oldestCreatedAt: ago(40) } : { count: 0, oldestCreatedAt: null },
    failed: busy
      ? { count: 2, recent: [{ name: "Queue test page.pdf", errorMessage: null }, { name: "Grade 9 handout.pdf", errorMessage: null }] }
      : { count: 0, recent: [] },
    agents: warnings === "told" ? [{ ...AGENTS[0]!, lastSeenAt: ago(95) }] : AGENTS,
    printers: busy ? PRINTERS : PRINTERS.map((p) => ({ ...p, status: "online" })),
    heldCount: busy ? 1 : 0,
    stuckDevices: busy ? 2 : 0,
  });
  const early = adminWarnings(WARNING_ROWS[warnings ?? ""] ?? [], attention, NOW);
  const rightNow = buildRightNow({
    now: NOW,
    agents: AGENTS,
    printers: busy ? PRINTERS : PRINTERS.map((p) => ({ ...p, status: "online" })),
    activeJobs: busy ? [{ id: "j1", jobNumber: "PR-1042", printerId: "p1", status: "printing", pages: 12, copies: 28 }] : [],
  });
  const steps = setupChecklist(
    { agents: 1, onlineAgents: 1, printers: 0, printerProfiles: 0, members: 1, policies: 0, quotas: 0 },
    { agents: "/admin/agents", printersSetup: "/admin/printers/setup", users: "/admin/users", policies: "/admin/policies" },
  );
  return (
    <AdminFrame isOrgAdmin isSuperAdmin userId="preview-user" pendingApprovals={busy ? 3 : 0} user={USER} pathnameOverride="/admin">
      <PageHeader title="Hi, Dana" description="Here is what needs you and what is printing right now." />
      {variant === "setup" && <SetupCardView steps={steps} />}
      <EarlyWarnings notes={early.notes} solved={early.solved} />
      {(early.attention.length > 0 || early.notes.length === 0) && <NeedsAttention items={early.attention} />}
      <RightNow rows={rightNow} />
      <div className="mb-6">
        <BigPrintCard />
      </div>
      <section aria-labelledby="recent">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="recent" className="text-base font-bold tracking-[-0.01em]">
            Recent jobs
          </h2>
          <ButtonLink href="/admin/reports" variant="ghost" size="sm">
            View all
          </ButtonLink>
        </div>
        <RecentJobs jobs={busy ? RECENT : []} emptyText="No prints yet. Jobs show up here as soon as someone prints." />
      </section>
    </AdminFrame>
  );
}

export function TeacherHomeSection({ variant = "quota" }: { variant?: "quota" | "noquota" | "empty" }) {
  const quota = variant === "quota" ? quotaCard({ limit: 665, used: 253, basis: "pdf_pages" }) : null;
  return (
    <div className="min-h-screen pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:pb-0">
      <MemberHeader userId="preview-user" isSuperAdmin={false} user={{ ...USER, roleLabel: "Staff" }} pathnameOverride="/home" />
      <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <h1 className="text-2xl font-bold tracking-[-0.03em]">Hi Dana</h1>
          <PrinterStatusPill status={{ tone: "ok", headline: "Printer ready", details: [], adminNotes: [], trays: [] }} printerName="Main office Kyocera" />
        </div>
        <div className="mb-5">
          <BigPrintCard />
        </div>
        {quota && <QuotaLine quota={quota} />}
        <InstallCard />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold tracking-[-0.01em]">Last jobs</h2>
          {variant !== "empty" && (
            <ButtonLink href="/jobs" variant="ghost" size="sm">
              View all
            </ButtonLink>
          )}
        </div>
        <RecentJobs jobs={variant === "empty" ? [] : MEMBER_RECENT} emptyText={teacherEmptyText()} />
      </main>
    </div>
  );
}
