import { compareAgentVersions, LATEST_AGENT_VERSION, narrowSuppliesSnapshot } from "@printio/shared";
import { isAgentOnline } from "@/lib/agent-detail";
import { timeAgo } from "@/lib/home/format";
import { STATUS_STALE_MS, SUPPLIES_STALE_MS } from "@/lib/printers/home-status";
import { WEB_BUILD_STALE_MS } from "@/lib/web-update-status";

/**
 * Green, yellow or red for one school, with the reason in plain words. Pure. The numbers that make a school red
 * (3 stuck jobs, 5 failures in a day) are a first guess; change them here.
 */
export const STUCK_RED = 3;
export const FAILED_RED = 5;

export type Level = "green" | "yellow" | "red";
export interface Health {
  level: Level;
  /** Worst first. Never empty. */
  reasons: string[];
}

export interface ServerState {
  status: string;
  paused: boolean;
  version: string | null;
  lastSeenAt: string | null;
  webState: string | null;
  webAt: string | null;
}
export interface PrinterState {
  status: string;
  statusCode: number | null;
  lastStatusAt: string | null;
  supplies: unknown;
  suppliesAt: string | null;
}
export interface HealthInput {
  servers: ServerState[];
  printers: PrinterState[];
  failedToday: number;
  stuck: number;
}

/** A version is self-reported by the print computer: only a plain dotted number is ever shown. */
export function safeVersion(v: unknown): string | null {
  return typeof v === "string" && /^\d{1,4}(\.\d{1,4}){0,3}$/.test(v) ? v : null;
}

export function needsUpdate(version: string | null): boolean {
  return compareAgentVersions(safeVersion(version), LATEST_AGENT_VERSION) === "outdated";
}

const fresh = (iso: string | null, nowMs: number, windowMs: number) => !!iso && nowMs - Date.parse(iso) <= windowMs;

/** What is wrong with one printer right now, as fixed phrases; [] when nothing, or when the report is too old to trust. */
export function printerTroubles(p: PrinterState, nowMs: number): { down: string | null; supplies: string[] } {
  if (!fresh(p.lastStatusAt, nowMs, STATUS_STALE_MS)) return { down: null, supplies: [] };
  let down: string | null = null;
  if (p.status === "error" || p.status === "offline") {
    const family = p.statusCode === null ? 0 : Math.floor(p.statusCode / 1000);
    down = p.status === "offline" ? "cannot be reached" : family === 41 ? "needs paper" : family === 42 ? "has a paper jam" : "needs attention";
  }
  const snapshot = fresh(p.suppliesAt, nowMs, SUPPLIES_STALE_MS) ? narrowSuppliesSnapshot(p.supplies) : null;
  const supplies: string[] = [];
  if (snapshot?.trays.some((t) => t.level === "empty")) supplies.push("A paper tray is empty");
  if (snapshot?.supplies.some((s) => s.level === "empty")) supplies.push("Toner or staples are empty");
  return { down, supplies };
}

export function schoolHealth(input: HealthInput, nowMs: number): Health {
  const red: string[] = [];
  const yellow: string[] = [];
  const servers = input.servers.filter((s) => s.status !== "disabled");
  const offline = servers.filter((s) => !isAgentOnline(s.lastSeenAt, nowMs));

  if (servers.length === 0) yellow.push("No print server set up yet");
  else if (offline.length === servers.length) {
    const seen = offline.map((s) => s.lastSeenAt).filter((t): t is string => !!t).sort().at(-1);
    red.push(`Print server offline, ${seen ? `last seen ${timeAgo(seen, new Date(nowMs))}` : "it has never connected"}`);
  } else if (offline.length > 0) {
    yellow.push(`${offline.length} of ${servers.length} print servers ${offline.length === 1 ? "is" : "are"} offline`);
  }
  if (servers.some((s) => s.paused)) yellow.push("Print server is paused");

  // With no server online, printer reports are old news.
  if (offline.length < servers.length) {
    const troubles = input.printers.map((p) => printerTroubles(p, nowMs));
    const down = troubles.map((t) => t.down).filter((d): d is string => !!d);
    if (down.length > 0) {
      const text = down.length === 1 ? `A printer ${down[0]}` : `${down.length} printers have problems`;
      (down.length === input.printers.length ? red : yellow).push(text);
    }
    yellow.push(...new Set(troubles.flatMap((t) => t.supplies)));
  }

  const jobs = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;
  if (input.stuck > 0) (input.stuck >= STUCK_RED ? red : yellow).push(`${jobs(input.stuck)} ${input.stuck === 1 ? "is" : "are"} stuck`);
  if (input.failedToday > 0) (input.failedToday >= FAILED_RED ? red : yellow).push(`${jobs(input.failedToday)} failed today`);

  if (servers.some((s) => s.webState === "failed")) yellow.push("The last website update failed");
  if (servers.some((s) => s.webState === "building" && !fresh(s.webAt, nowMs, WEB_BUILD_STALE_MS))) yellow.push("A website update has not finished");

  const old = servers.find((s) => needsUpdate(s.version));
  if (old) yellow.push(`Update needed (has ${old.version}, newest is ${LATEST_AGENT_VERSION})`);

  if (red.length > 0) return { level: "red", reasons: [...red, ...yellow] };
  if (yellow.length > 0) return { level: "yellow", reasons: yellow };
  return { level: "green", reasons: ["Everything looks fine"] };
}

const ORDER: Record<Level, number> = { red: 0, yellow: 1, green: 2 };

export function sortTroubleFirst<T extends { name: string; health: Health }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      ORDER[a.health.level] - ORDER[b.health.level] ||
      (a.health.level === "green" ? 0 : b.health.reasons.length - a.health.reasons.length) ||
      a.name.localeCompare(b.name),
  );
}
