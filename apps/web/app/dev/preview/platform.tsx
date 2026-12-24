import { PlatformFrame } from "@/app/platform/PlatformFrame";
import { SchoolView, SchoolsView } from "@/app/platform/views";
import { TwoStepForm } from "@/app/platform/two-step/TwoStepForm";
import { loadOverview, loadSchool, type PlatformReader } from "@/lib/platform/status";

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

export async function PlatformPreview({ page }: { page: "schools" | "school" | "twostep" }) {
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
    return <PlatformFrame role="super_admin">{result.state === "ok" && <SchoolView school={result.school} now={now} />}</PlatformFrame>;
  }
  const result = await loadOverview(reader, now);
  return <PlatformFrame role="super_admin">{result.state === "ok" && <SchoolsView schools={result.schools} now={now} />}</PlatformFrame>;
}
