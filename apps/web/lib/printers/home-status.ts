import { narrowSuppliesSnapshot, type SupplyLevel, type TrayReport } from "@printio/shared";
import { printerSaysLine } from "./status-label";

/**
 * The calm printer-status pill on the member home page: one headline, a few detail lines, and notes only admins see.
 * Pure and display-only. It never claims more than the stored report says: an old report reads as "not known".
 */

/** No status report for this long reads as "not known". The heartbeat re-stamps an unchanged printer every 5 minutes. */
export const STATUS_STALE_MS = 7 * 60_000;
/** Tray and toner levels older than this are ignored (the agent re-reads them about every minute while it runs). */
export const SUPPLIES_STALE_MS = 15 * 60_000;

export interface HomePrinterRow {
  status: string;
  status_detail: string | null;
  status_code: number | null;
  last_status_at: string | null;
  supplies: unknown;
  supplies_at: string | null;
  tray_labels: unknown;
}

export interface HomeTrayLine {
  key: string;
  label: string;
  printerName: string;
  level: SupplyLevel;
  percent: number | null;
  mediaName: string | null;
}

export interface HomeStatus {
  tone: "ok" | "warn" | "unknown";
  headline: string;
  details: string[];
  /** Admins only (empty for members): toner, staples, how fresh the report is. */
  adminNotes: string[];
  /** Admins only (empty for members): every tray from a fresh snapshot, with the admin's name for it. */
  trays: HomeTrayLine[];
}

export const STATUS_NOT_KNOWN = "Printer status not known right now";
export const PRINTER_READY = "Printer ready";

function ageMs(iso: string | null, now: Date): number {
  if (!iso) return Infinity;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? now.getTime() - t : Infinity;
}

/** The admin's name for each tray key (only non-empty strings count). */
export function readTrayLabels(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

export function trayLabel(tray: Pick<TrayReport, "key" | "printerName">, labels: Record<string, string>): string {
  return labels[tray.key] ?? tray.printerName;
}

function joinNames(names: string[]): string {
  return names.length === 2 ? `${names[0]} and ${names[1]}` : names.join(", ");
}

function withPercent(percent: number | null): string {
  return percent === null ? "" : ` (about ${percent}%)`;
}

export function homePrinterStatus(row: HomePrinterRow, now: Date, isAdmin: boolean): HomeStatus {
  const adminNotes: string[] = [];
  const statusAge = ageMs(row.last_status_at, now);
  if (statusAge > STATUS_STALE_MS || !["online", "offline", "error"].includes(row.status)) {
    if (isAdmin) {
      adminNotes.push(
        statusAge === Infinity
          ? "The print server has not reported this printer's status yet."
          : `No status report from the print server for ${Math.round(statusAge / 60_000)} minutes. Is the print agent running?`,
      );
    }
    return { tone: "unknown", headline: STATUS_NOT_KNOWN, details: [], adminNotes, trays: [] };
  }

  const snapshot = ageMs(row.supplies_at, now) <= SUPPLIES_STALE_MS ? narrowSuppliesSnapshot(row.supplies) : null;
  const labels = readTrayLabels(row.tray_labels);
  const trays: HomeTrayLine[] = (snapshot?.trays ?? []).map((t) => ({ ...t, label: trayLabel(t, labels) }));
  const empty = trays.filter((t) => t.level === "empty").map((t) => t.label);
  const lowLines = trays.filter((t) => t.level === "low").map((t) => `${t.label} is running low${withPercent(t.percent)}`);
  const emptyHeadline =
    empty.length === 0 ? null : empty.length === 1 ? `${empty[0]} is empty` : empty.length === 2 ? `${joinNames(empty)} are empty` : `${empty.length} paper trays are empty`;

  if (isAdmin) {
    for (const s of snapshot?.supplies ?? []) {
      if (s.level === "empty") adminNotes.push(`${s.name} is empty`);
      else if (s.level === "low") adminNotes.push(`${s.name} is low${withPercent(s.percent)}`);
    }
    if (!snapshot) adminNotes.push(row.supplies_at ? "Tray and toner levels have not been read recently." : "Tray and toner levels have not been read yet.");
  }
  const adminTrays = isAdmin ? trays : [];

  if (row.status === "offline" || row.status === "error") {
    const headline = printerSaysLine(row.status, row.status_detail) ?? STATUS_NOT_KNOWN;
    const details = [...(emptyHeadline ? (empty.length > 2 ? empty.map((l) => `${l} is empty`) : [emptyHeadline]) : []), ...lowLines];
    return { tone: "warn", headline, details, adminNotes, trays: adminTrays };
  }

  if (emptyHeadline) {
    const details = [...(empty.length > 2 ? empty.map((l) => `${l} is empty`) : []), ...lowLines];
    return { tone: "warn", headline: emptyHeadline, details, adminNotes, trays: adminTrays };
  }

  return { tone: "ok", headline: PRINTER_READY, details: lowLines, adminNotes, trays: adminTrays };
}
