import { PlatformFrame } from "@/app/platform/PlatformFrame";
import { SchoolView, SchoolsView } from "@/app/platform/views";
import { TwoStepForm } from "@/app/platform/two-step/TwoStepForm";
import { loadOverview, loadSchool, type PlatformReader } from "@/lib/platform/status";
import { WarningsSection } from "@/app/platform/(console)/schools/[schoolId]/WarningsSection";
import type { SchoolWarning, SchoolWarnings, WatchState } from "@/lib/platform/warnings";

/** Made-up schools for the platform dashboard, run through the real loaders. */
const now = new Date();
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const server = (over: object = {}) => ({ id: id(7), name: "Office computer", status: "active", paused: false, version: "0.2.5", last_seen_at: ago(1), web_state: null, web_at: null, ...over });
const printer = (over: object = {}) => ({ id: id(8), name: "Teachers' room copier", model: "TASKalfa MZ8500i", status: "online", status_code: 10001, last_status_at: ago(1), supplies: null, supplies_at: null, ...over });
const school = (n: number, name: string, over: object = {}) => ({
  organization_id: id(n), id: id(n), name, members: 42, jobs_30d: 613, failed_today: 0, stuck: 0,
  servers: [server()], printers: [printer()], ...over,
});

const SCHOOLS = [
  school(1, "Maple Street Academy", { web: 0 }),
  school(2, "Riverside Day School", { stuck: 4, failed_today: 2, jobs_30d: 1280, members: 118, servers: [server({ last_seen_at: ago(190), version: "0.2.3", web_state: "failed", web_at: ago(1500) })] }),
  school(3, "Hillcrest Girls High School", {
    failed_today: 1, members: 67, jobs_30d: 904,
    servers: [server({ web_state: "done", web_at: ago(2900) })],
    printers: [printer(), printer({ name: "Library printer", model: "ECOSYS P3260dn", status: "error", status_code: 42001 })],
  }),
  school(4, "Oak Grove Preschool", { members: 9, jobs_30d: 0, servers: [], printers: [] }),
];

const reader: PlatformReader = {
  async rpc(fn) {
    if (fn === "platform_school_overview") return { data: SCHOOLS, error: null };
    const s = SCHOOLS[1]!;
    return {
      error: null,
      data: {
        school: s,
        servers: [...s.servers, server({ id: id(6), name: "Spare laptop", last_seen_at: ago(60 * 24 * 3), version: "0.2.5" })],
        printers: [printer({ last_status_at: ago(195) }), printer({ id: id(9), name: "Front office", model: "ECOSYS M3655idn", status: "offline", status_code: null, last_status_at: ago(200) })],
        failed_jobs: [
          { at: ago(200), printer_id: id(8), error_message: "ECONNREFUSED" },
          { at: ago(230), printer_id: id(8), error_message: "timed out" },
          { at: ago(2000), printer_id: id(9), error_message: "lease expired" },
        ],
        stuck_jobs: [{ at: ago(195), printer_id: id(8), status: "approved" }],
      },
    };
  },
};

const jev = { calls: 7, failed: 1, tokens: 12_400 };
const WATCH: Record<string, WatchState> = {
  ok: { state: "ok", lastRunAt: ago(3), jev },
  late: { state: "ok", lastRunAt: ago(140), jev },
  never: { state: "ok", lastRunAt: null, jev: { calls: 0, failed: 0, tokens: 0 } },
  off: { state: "off" },
  error: { state: "error" },
};

const warning = (over: Partial<SchoolWarning>): SchoolWarning => ({
  id: "w1", name: "Print server offline", team: true, openedAt: ago(190), solvedAt: null, closed: false, facts: ["1 print server, none answering"], lastSeenAt: ago(190),
  decidedBy: "A fixed rule", toldAt: ago(180), taken: null, ...over,
});
const WARNINGS: Record<string, SchoolWarnings> = {
  ok: {
    state: "ok",
    open: [
      warning({}),
      warning({ id: "w2", name: "Many prints failing", lastSeenAt: null, decidedBy: "Jev: 83% that a developer is needed", facts: ["5 prints failed in 3 hours", "2 prints worked in 3 hours", "The print computer could not send it to the printer (4)"], taken: { at: ago(20), by: "Pat Levine" } }),
      warning({ id: "w3", name: "Printer needs someone", team: false, lastSeenAt: null, toldAt: null, facts: ["1 printer in trouble", "1 with a paper jam"] }),
      warning({ id: "w4", name: "Prints stuck", lastSeenAt: null, toldAt: null, decidedBy: "Not clear, so you were told", facts: ["4 prints stuck for over 30 minutes"] }),
    ],
    solved: [warning({ id: "w5", name: "Update failed", lastSeenAt: null, facts: ["The last website update failed"], openedAt: ago(3000), solvedAt: ago(2800) })],
  },
  none: { state: "ok", open: [], solved: [] },
  error: { state: "error" },
};

export async function PlatformPreview({ page, variant = "ok" }: { page: "schools" | "school" | "twostep"; variant?: string }) {
  if (page === "twostep") {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-4 py-8">
        <h1 className="text-xl font-semibold">Second sign-in step</h1>
        <TwoStepForm hasFactor />
      </main>
    );
  }
  if (page === "school") {
    const result = await loadSchool(reader, id(2), now);
    return (
      <PlatformFrame role="super_admin">
        {result.state === "ok" && (
          <SchoolView school={result.school} now={now} warnings={<WarningsSection schoolId={id(2)} warnings={WARNINGS[variant] ?? WARNINGS.ok!} canTake />} />
        )}
      </PlatformFrame>
    );
  }
  const result = await loadOverview(reader, now);
  const watch = WATCH[variant] ?? WATCH.ok!;
  const warnings = watch.state === "ok" ? { [id(2)]: ["Print server offline", "Many prints failing"] } : {};
  return (
    <PlatformFrame role="super_admin">
      {result.state === "ok" && <SchoolsView schools={result.schools} now={now} watch={watch} warnings={warnings} />}
    </PlatformFrame>
  );
}
