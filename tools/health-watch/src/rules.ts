// The fixed rules. Pure: one school from watch.snapshot() and the time go in; what to report and what is solved come
// out. The recorded error text of a failed job is turned into a kind here and goes no further.
import { failureKind, type FailureKind } from "../../../apps/web/lib/job-failure.ts";

// The same numbers the website uses (test/rules.test.ts checks they still are).
export const ONLINE_MS = 5 * 60_000; // AGENT_ONLINE_WINDOW_MS
export const PRINTER_FRESH_MS = 7 * 60_000; // STATUS_STALE_MS
export const BUILD_STALE_MS = 30 * 60_000; // WEB_BUILD_STALE_MS

export const OFFLINE_MS = 30 * 60_000;
export const ABSENT_MS = 15 * 60_000;
export const REJUDGE_MS = 60 * 60_000;
export const FAILING = 5;
export const RESTARTS = 3;
export const STUCK = 3;
export const OUR_KINDS_FOR_TEAM = 3;

export type Kind = "server_offline" | "server_restarting" | "update_failed" | "jobs_stuck" | "jobs_failing" | "printer";
export type Audience = "school" | "team";
export type DecidedBy = "rule" | "jev" | "unsure";
export type Facts = Record<string, unknown>;

export interface OpenProblem {
  id: string;
  kind: Kind;
  audience: Audience;
  decided_by: DecidedBy;
  developer_chance: number | null;
  facts: Facts;
  opened_at: string;
  last_seen_at: string;
  told_at: string | null;
}

export interface School {
  id: string;
  name: string;
  timezone: string;
  servers: { status: string; paused: boolean; version: string | null; last_seen_at: string | null; web_state: string | null; web_at: string | null }[];
  printers: { status: string; status_code: number | null; last_status_at: string | null }[];
  failed: { at: string; error: string | null }[];
  printed: number;
  stuck: number;
  open: OpenProblem[];
}

export interface Verdict {
  audience: Audience;
  decidedBy: DecidedBy;
  chance: number | null;
}
/** verdict null = unclear, ask Jev. */
export interface Report {
  kind: Kind;
  facts: Facts;
  verdict: Verdict | null;
}
export interface Outcome {
  report: Report[];
  solve: string[];
}

const RESTART_KINDS: readonly FailureKind[] = ["computer_restarted", "computer_silent"];
/** Failures that are about the printer itself. */
const PRINTER_KINDS: readonly FailureKind[] = ["printer_attention", "printer_problem"];
/** Also explained once a printer is known to be in trouble. */
const WHILE_PRINTER_DOWN: readonly FailureKind[] = [...PRINTER_KINDS, "gave_up", "waiting", "network", "timeout"];
/** Failures a person at the school cannot cause or fix at the printer. */
const OUR_KINDS: readonly FailureKind[] = ["computer_restarted", "computer_silent", "queue_missing", "download", "send", "spooler_unconfirmed", "other"];

const teamRule: Verdict = { audience: "team", decidedBy: "rule", chance: null };
const schoolRule: Verdict = { audience: "school", decidedBy: "rule", chance: null };

const age = (iso: string | null, now: number) => (iso ? now - Date.parse(iso) : Infinity);
const tally = (kinds: FailureKind[]) => {
  const counts: Partial<Record<FailureKind, number>> = {};
  for (const k of kinds) counts[k] = (counts[k] ?? 0) + 1;
  return counts;
};
const kept = (open: OpenProblem): Verdict => ({ audience: open.audience, decidedBy: open.decided_by, chance: open.developer_chance });
const touch = (open: OpenProblem): Report => ({ kind: open.kind, facts: open.facts, verdict: kept(open) });

/** An unclear case: ask Jev for a new problem; for an open one only if the school has it and enough changed. */
function unclear(kind: Kind, facts: Facts & { count: number }, open: OpenProblem | undefined, now: number): Report {
  if (!open) return { kind, facts, verdict: null };
  const judgedAt = typeof open.facts.judged_at === "string" ? open.facts.judged_at : null;
  const judgedCount = typeof open.facts.judged_count === "number" ? open.facts.judged_count : null;
  const again = open.audience === "school" && (age(judgedAt, now) >= REJUDGE_MS || (judgedCount !== null && facts.count >= 2 * judgedCount));
  if (again) return { kind, facts, verdict: null };
  return { kind, facts: judgedAt ? { ...facts, judged_at: judgedAt, judged_count: judgedCount } : facts, verdict: kept(open) };
}

export function evaluate(school: School, now: number): Outcome {
  const open = new Map(school.open.map((p) => [p.kind, p]));
  const report: Report[] = [];
  const solve: string[] = [];
  const absent = (p: OpenProblem) => {
    if (age(p.last_seen_at, now) >= ABSENT_MS) solve.push(p.id);
  };

  const connected = school.servers.filter((s) => s.status !== "disabled" && s.last_seen_at);
  const newest = connected.map((s) => s.last_seen_at!).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
  const offline = connected.length > 0 && age(newest, now) >= OFFLINE_MS;
  const offlineOpen = open.get("server_offline");

  if (offline) {
    report.push({
      kind: "server_offline",
      facts: { servers: connected.length, last_seen_at: newest },
      verdict: teamRule,
    });
    // Nothing else can be known now: open nothing, and keep what is open from looking solved.
    for (const p of school.open) if (p.kind !== "server_offline") report.push(touch(p));
    return { report, solve };
  }
  if (offlineOpen) {
    // Solved as soon as a server is seen again. With no server left at all, wait like the others.
    if (connected.length > 0) solve.push(offlineOpen.id);
    else absent(offlineOpen);
  }

  const online = age(newest, now) < ONLINE_MS;
  /** A silent server (not yet "offline") tells us nothing: open problems stay as they are. */
  const unknown = connected.length > 0 && !online;
  const found = new Set<Kind>();
  const push = (r: Report) => {
    found.add(r.kind);
    report.push(r);
  };

  // Website update.
  const active = school.servers.filter((s) => s.status !== "disabled");
  const failedUpdate = active.find((s) => s.web_state === "failed");
  const slowUpdate = active.find((s) => s.web_state === "building" && age(s.web_at, now) > BUILD_STALE_MS);
  const update = failedUpdate ?? slowUpdate;
  if (update) push({ kind: "update_failed", facts: { state: update.web_state, since: update.web_at }, verdict: teamRule });

  const kinds = school.failed.map((f) => failureKind(f.error));
  const counts = tally(kinds);

  // A print computer that keeps restarting.
  const restarts = kinds.filter((k) => RESTART_KINDS.includes(k)).length;
  const restarting = restarts >= RESTARTS;
  if (restarting) push({ kind: "server_restarting", facts: { restarts, window_hours: 3 }, verdict: teamRule });

  // A printer's own trouble.
  const down = school.printers.filter((p) => {
    if (age(p.last_status_at, now) > PRINTER_FRESH_MS) return false;
    const family = p.status_code === null ? 0 : Math.floor(p.status_code / 1000);
    return family === 41 || family === 42 || p.status === "offline" || p.status === "error";
  });
  const explained = (k: FailureKind) => (restarting && RESTART_KINDS.includes(k)) || (down.length > 0 && WHILE_PRINTER_DOWN.includes(k));
  let rest = kinds.filter((k) => !explained(k));
  const mostlyPrinter = rest.length >= FAILING && rest.filter((k) => PRINTER_KINDS.includes(k)).length * 2 > rest.length;
  if (down.length > 0 || mostlyPrinter) {
    const family = (n: number) => down.filter((p) => Math.floor((p.status_code ?? 0) / 1000) === n).length;
    push({
      kind: "printer",
      facts: {
        printers: down.length,
        needs_paper: family(41),
        paper_jam: family(42),
        cannot_be_reached: down.filter((p) => p.status === "offline").length,
        failed_jobs: kinds.filter((k) => WHILE_PRINTER_DOWN.includes(k)).length,
      },
      verdict: schoolRule,
    });
  }
  if (mostlyPrinter) rest = rest.filter((k) => !WHILE_PRINTER_DOWN.includes(k));

  // Failures nothing above explains.
  if (rest.length >= FAILING) {
    const facts = { count: rest.length, failed: kinds.length, printed: school.printed, kinds: counts };
    const ours = new Set(rest.filter((k) => OUR_KINDS.includes(k)));
    const current = open.get("jobs_failing");
    push(ours.size >= OUR_KINDS_FOR_TEAM ? { kind: "jobs_failing", facts, verdict: teamRule } : unclear("jobs_failing", facts, current, now));
  }

  // Stuck jobs. A printer in trouble explains them; an already open problem stays while they are still stuck.
  if (school.stuck >= STUCK) {
    const current = open.get("jobs_stuck");
    const facts = { count: school.stuck, stuck: school.stuck, printed: school.printed, failed: kinds.length };
    if (online && down.length === 0) push(unclear("jobs_stuck", facts, current, now));
    else if (current) push(touch(current));
  }

  for (const p of school.open) {
    if (p.kind === "server_offline" || found.has(p.kind)) continue;
    if (unknown) report.push(touch(p));
    else absent(p);
  }
  return { report, solve };
}
