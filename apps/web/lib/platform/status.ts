import "server-only";
import { isAgentOnline } from "@/lib/agent-detail";
import { FAILURE_KINDS, failureKind } from "@/lib/job-failure";
import { logger } from "@/lib/logger";
import { STATUS_STALE_MS } from "@/lib/printers/home-status";
import { narrowWebUpdateStatus, type WebUpdateState } from "@/lib/web-update-status";
import { needsUpdate, printerTroubles, safeVersion, schoolHealth, sortTroubleFirst, type Health, type PrinterState, type ServerState } from "./health";

/**
 * The data behind the two dashboard pages (database side: migration 0066).
 *
 * PRIVACY RULE: every object returned here is built field by field. Never spread a database row, and never pass on
 * free text written by a print computer or by the job pipeline (error messages can contain file names): only states,
 * numbers, times, the school's own names for its servers and printers, and the fixed phrases from this code.
 * lib/db-test/platform-page-data.db.test.ts checks the returned data.
 */

export interface PlatformReader {
  rpc(
    fn: "platform_school_overview" | "platform_school_detail",
    args: { p_now: string; p_organization_id?: string },
  ): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

export interface WebUpdate {
  state: WebUpdateState;
  at: string | null;
}

export interface SchoolRow {
  id: string;
  name: string;
  health: Health;
  servers: { total: number; online: number; lastSeenAt: string | null };
  versions: string[];
  updateNeeded: boolean;
  lastWebUpdate: WebUpdate | null;
  printers: number;
  printerProblems: number;
  failedToday: number;
  stuck: number;
  jobs30d: number;
  members: number;
}

export interface SchoolDetail extends Omit<SchoolRow, "servers" | "printers" | "versions" | "lastWebUpdate"> {
  servers: {
    id: string;
    name: string;
    online: boolean;
    disabled: boolean;
    paused: boolean;
    lastSeenAt: string | null;
    version: string | null;
    updateNeeded: boolean;
    webUpdate: WebUpdate | null;
  }[];
  printers: { id: string; name: string; model: string | null; state: "Ready" | "Problem" | "Not known"; troubles: string[]; lastReportAt: string | null }[];
  /** Newest first: what kind, when, and on which printer. */
  problems: { kind: string; at: string; printer: string | null }[];
}

type Failed = { state: "needs-update" } | { state: "error" };
export type OverviewResult = { state: "ok"; schools: SchoolRow[] } | Failed;
export type SchoolResult = { state: "ok"; school: SchoolDetail } | { state: "not-found" } | Failed;

const MAX_PROBLEMS = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STUCK_LABEL: Record<string, string> = {
  approved: "Stuck: waiting for the print server",
  claimed: "Stuck: the print server took it and stopped",
  downloading: "Stuck: the print server is still fetching it",
  downloaded: "Stuck: fetched but not sent to the printer",
  printing: "Stuck: still printing",
};

type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number => Number(v ?? 0) || 0;
const list = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const time = (v: unknown): string | null => {
  const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

function failed(error: { code?: string; message?: string }): Failed {
  // PGRST202 / 42883: the function is not there, i.e. migration 0066 has not been applied to this database yet.
  if (error.code === "PGRST202" || error.code === "42883") return { state: "needs-update" };
  logger.error("platform dashboard read failed", { code: error.code, error: error.message });
  return { state: "error" };
}

function serverState(a: Row): ServerState {
  const web = narrowWebUpdateStatus({ state: a.web_state, at: a.web_at });
  return {
    status: str(a.status) ?? "pending",
    paused: a.paused === true,
    version: safeVersion(a.version),
    lastSeenAt: time(a.last_seen_at),
    webState: web?.state ?? null,
    webAt: web?.at ?? null,
  };
}

function printerState(p: Row): PrinterState {
  return {
    status: str(p.status) ?? "unknown",
    statusCode: typeof p.status_code === "number" ? p.status_code : null,
    lastStatusAt: time(p.last_status_at),
    supplies: p.supplies ?? null,
    suppliesAt: time(p.supplies_at),
  };
}

function webUpdateOf(s: ServerState): WebUpdate | null {
  return s.webState ? { state: s.webState as WebUpdateState, at: s.webAt } : null;
}

function schoolRow(o: Row, servers: ServerState[], printers: PrinterState[], nowMs: number): SchoolRow {
  const failedToday = num(o.failed_today);
  const stuck = num(o.stuck);
  const enabled = servers.filter((s) => s.status !== "disabled");
  const online = enabled.filter((s) => isAgentOnline(s.lastSeenAt, nowMs)).length;
  const updates = enabled.map(webUpdateOf).filter((u): u is WebUpdate => !!u);
  return {
    id: String(o.organization_id ?? o.id),
    name: String(o.name ?? ""),
    health: schoolHealth({ servers, printers, failedToday, stuck }, nowMs),
    servers: { total: enabled.length, online, lastSeenAt: enabled.map((s) => s.lastSeenAt).filter((t): t is string => !!t).sort().at(-1) ?? null },
    versions: [...new Set(enabled.map((s) => s.version).filter((v): v is string => !!v))],
    updateNeeded: enabled.some((s) => needsUpdate(s.version)),
    lastWebUpdate: updates.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""))[0] ?? null,
    printers: printers.length,
    printerProblems: online === 0 ? 0 : printers.filter((p) => { const t = printerTroubles(p, nowMs); return t.down || t.supplies.length > 0; }).length,
    failedToday,
    stuck,
    jobs30d: num(o.jobs_30d),
    members: num(o.members),
  };
}

export async function loadOverview(db: PlatformReader, now: Date): Promise<OverviewResult> {
  const { data, error } = await db.rpc("platform_school_overview", { p_now: now.toISOString() });
  if (error) return failed(error);
  const schools = list(data).map((o) => schoolRow(o, list(o.servers).map(serverState), list(o.printers).map(printerState), now.getTime()));
  return { state: "ok", schools: sortTroubleFirst(schools) };
}

export async function loadSchool(db: PlatformReader, organizationId: string, now: Date): Promise<SchoolResult> {
  if (!UUID.test(organizationId)) return { state: "not-found" };
  const { data, error } = await db.rpc("platform_school_detail", { p_now: now.toISOString(), p_organization_id: organizationId });
  if (error) return failed(error);
  if (!data) return { state: "not-found" };
  const raw = data as Row;
  const school = raw.school as Row;
  const nowMs = now.getTime();
  const agents = list(raw.servers);
  const printerRows = list(raw.printers);
  const row = schoolRow(school, agents.map(serverState), printerRows.map(printerState), nowMs);
  const printerName = new Map(printerRows.map((p) => [p.id, str(p.name)]));

  const problems = [
    // The recorded error text is read here, turned into a kind, and dropped.
    ...list(raw.failed_jobs).map((j) => ({ kind: FAILURE_KINDS[failureKind(str(j.error_message))] as string, at: time(j.at), printer: printerName.get(j.printer_id) ?? null })),
    ...list(raw.stuck_jobs).map((j) => ({ kind: STUCK_LABEL[String(j.status)] ?? "Stuck", at: time(j.at), printer: printerName.get(j.printer_id) ?? null })),
  ]
    .filter((p): p is { kind: string; at: string; printer: string | null } => !!p.at)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MAX_PROBLEMS);

  return {
    state: "ok",
    school: {
      id: row.id,
      name: row.name,
      health: row.health,
      updateNeeded: row.updateNeeded,
      printerProblems: row.printerProblems,
      failedToday: row.failedToday,
      stuck: row.stuck,
      jobs30d: row.jobs30d,
      members: row.members,
      servers: agents.map((a) => {
        const s = serverState(a);
        return {
          id: String(a.id),
          name: String(a.name ?? ""),
          online: s.status !== "disabled" && isAgentOnline(s.lastSeenAt, nowMs),
          disabled: s.status === "disabled",
          paused: s.paused,
          lastSeenAt: s.lastSeenAt,
          version: s.version,
          updateNeeded: needsUpdate(s.version),
          webUpdate: webUpdateOf(s),
        };
      }),
      printers: printerRows.map((p) => {
        const s = printerState(p);
        const t = printerTroubles(s, nowMs);
        const down = t.down === "has a paper jam" ? "paper jam" : t.down;
        const troubles = [...(down ? [capital(down)] : []), ...t.supplies];
        const ready = s.status === "online" && !!s.lastStatusAt && nowMs - Date.parse(s.lastStatusAt) <= STATUS_STALE_MS;
        return {
          id: String(p.id),
          name: String(p.name ?? ""),
          model: str(p.model),
          state: troubles.length > 0 ? "Problem" : ready ? "Ready" : "Not known",
          troubles,
          lastReportAt: s.lastStatusAt,
        };
      }),
      problems,
    },
  };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
