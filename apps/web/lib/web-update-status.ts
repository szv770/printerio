/**
 * INTERIM (delete when the website moves to Cloudflare, phase H/J in docs/TARGET-ARCHITECTURE.md): the website runs on
 * the print server's own PC for now, and "Update this server" rebuilds it in a background task whose only record is
 * C:\ProgramData\Printio\WebUpdate\status.json. The Agent reads that file and sends it with its heartbeat
 * (apps/agent/src/web-update-status.ts); it is stored on agents.web_update_status (migration 0057) and shown on the
 * print server page. Self-reported and display only: nothing branches on it.
 */
import { timeAgo } from "@/lib/home/format";

export type WebUpdateState = "building" | "done" | "failed";

export interface WebUpdateStatus {
  state: WebUpdateState;
  message: string;
  /** ISO time the rebuild wrote this state, or null when the PC's time could not be read. */
  at: string | null;
}

export const MAX_WEB_UPDATE_MESSAGE = 500;

/** A rebuild normally takes a few minutes; past this, "building" more likely means the task died mid-way. */
export const WEB_BUILD_STALE_MS = 30 * 60_000;

const STATES: readonly WebUpdateState[] = ["building", "done", "failed"];

/** Narrows a self-reported (or stored) value to what the column holds; null for anything unusable. Never throws. */
export function narrowWebUpdateStatus(value: unknown): WebUpdateStatus | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.state !== "string" || !STATES.includes(v.state as WebUpdateState)) return null;
  const message = typeof v.message === "string" ? v.message.replace(/\s+/g, " ").trim().slice(0, MAX_WEB_UPDATE_MESSAGE) : "";
  const parsed = typeof v.at === "string" ? Date.parse(v.at) : Number.NaN;
  return { state: v.state as WebUpdateState, message, at: Number.isNaN(parsed) ? null : new Date(parsed).toISOString() };
}

export function sameWebUpdateStatus(a: WebUpdateStatus | null, b: WebUpdateStatus | null): boolean {
  return a?.state === b?.state && a?.message === b?.message && a?.at === b?.at;
}

export interface WebUpdateView {
  tone: "primary" | "success" | "danger" | "warning";
  title: string;
  message: string;
  /** "3 min ago", or null when the time is unknown. */
  when: string | null;
  /** Still building, recently enough that the page should keep re-reading. */
  inProgress: boolean;
}

/** What the print server page shows about the last website rebuild, or null when nothing was ever reported. */
export function deriveWebUpdateView(stored: unknown, nowMs: number): WebUpdateView | null {
  const status = narrowWebUpdateStatus(stored);
  if (!status) return null;
  const when = status.at ? timeAgo(status.at, new Date(nowMs)) : null;
  const ageMs = status.at ? nowMs - Date.parse(status.at) : Number.POSITIVE_INFINITY;
  if (status.state === "done") return { tone: "success", title: "Website updated", message: status.message, when, inProgress: false };
  if (status.state === "failed") return { tone: "danger", title: "Website update failed", message: status.message, when, inProgress: false };
  if (ageMs > WEB_BUILD_STALE_MS) {
    return {
      tone: "warning",
      title: "Website update may have stopped",
      message: `It started building ${when ?? "a while ago"} and has not finished. The site keeps running the old version. Press Update again, or check update.log on the PC.`,
      when,
      inProgress: false,
    };
  }
  return { tone: "primary", title: "Website building...", message: status.message, when, inProgress: true };
}
