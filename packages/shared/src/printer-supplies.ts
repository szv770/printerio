/**
 * Paper trays and supplies (toner, staples...) as a print agent reads them from a printer over SNMP (the standard Printer
 * MIB, RFC 3805: prtInputTable 1.3.6.1.2.1.43.8.2.1 and prtMarkerSuppliesTable 1.3.6.1.2.1.43.11.1.1). DISPLAY-ONLY: it
 * never decides who may print or what happens to a job. The agent sends a SuppliesSnapshot in its heartbeat's probe report;
 * the website narrows it with narrowSuppliesSnapshot (never trusts the shape) and stores it on the printer.
 */
import { sanitizePrinterDisplay } from "./pjl-status";

export type SupplyLevel = "empty" | "low" | "ok" | "unknown";

export interface TrayReport {
  /** Stable key for the tray: the prtInputTable row index as a string ("1".."99"). Admin tray names are keyed by it. */
  key: string;
  /** The printer's own name for the tray (prtInputName, else prtInputDescription), e.g. "Cassette 1", "MP Tray". */
  printerName: string;
  level: SupplyLevel;
  /** 0-100 when the printer reports a real count and capacity; null otherwise. */
  percent: number | null;
  /** The printer's media name for the tray when it reports one ("Letter", "Ledger"), else null. */
  mediaName: string | null;
}

export interface SupplyReport {
  /** prtMarkerSuppliesTable row index as a string. */
  key: string;
  /** The printer's own description, e.g. "Black Toner", "Staple". */
  name: string;
  level: SupplyLevel;
  percent: number | null;
}

export interface SuppliesSnapshot {
  trays: TrayReport[];
  supplies: SupplyReport[];
}

/** At or below this percentage a tray or supply counts as low. */
export const LOW_PERCENT = 15;
const MAX_ROWS = 16;
const KEY = /^[1-9][0-9]?$/;

/**
 * Level from the Printer MIB's current level and capacity. The MIB's special values: -1 other, -2 unknown,
 * -3 "some remaining, amount unknown" (treated as ok). A capacity of 0 or less means the count cannot be turned into a share.
 */
export function levelFromCounts(current: number, max: number): { level: SupplyLevel; percent: number | null } {
  if (!Number.isFinite(current) || !Number.isFinite(max)) return { level: "unknown", percent: null };
  if (current === -3) return { level: "ok", percent: null };
  if (current < 0) return { level: "unknown", percent: null };
  if (current === 0) return { level: "empty", percent: 0 };
  if (max <= 0) return { level: "ok", percent: null };
  const percent = Math.max(0, Math.min(100, Math.round((current / max) * 100)));
  return { level: percent <= LOW_PERCENT ? "low" : "ok", percent };
}

function narrowLevel(x: unknown): SupplyLevel | null {
  return x === "empty" || x === "low" || x === "ok" || x === "unknown" ? x : null;
}

function narrowPercent(x: unknown): number | null | undefined {
  if (x === null) return null;
  if (typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 100) return x;
  return undefined;
}

function narrowName(x: unknown): string | undefined {
  return typeof x === "string" ? sanitizePrinterDisplay(x)?.slice(0, 60) : undefined;
}

/** Strict check of what an agent sent. Anything malformed is dropped; a snapshot with nothing usable is null. */
export function narrowSuppliesSnapshot(input: unknown): SuppliesSnapshot | null {
  if (typeof input !== "object" || input === null) return null;
  const o = input as Record<string, unknown>;
  const trays: TrayReport[] = [];
  const supplies: SupplyReport[] = [];
  const seenTray = new Set<string>();
  const seenSupply = new Set<string>();
  for (const t of Array.isArray(o.trays) ? o.trays.slice(0, MAX_ROWS * 2) : []) {
    if (typeof t !== "object" || t === null) continue;
    const r = t as Record<string, unknown>;
    const level = narrowLevel(r.level);
    const percent = narrowPercent(r.percent);
    const printerName = narrowName(r.printerName);
    if (typeof r.key !== "string" || !KEY.test(r.key) || seenTray.has(r.key) || !level || percent === undefined || !printerName) continue;
    seenTray.add(r.key);
    trays.push({ key: r.key, printerName, level, percent, mediaName: narrowName(r.mediaName) ?? null });
    if (trays.length >= MAX_ROWS) break;
  }
  for (const s of Array.isArray(o.supplies) ? o.supplies.slice(0, MAX_ROWS * 2) : []) {
    if (typeof s !== "object" || s === null) continue;
    const r = s as Record<string, unknown>;
    const level = narrowLevel(r.level);
    const percent = narrowPercent(r.percent);
    const name = narrowName(r.name);
    if (typeof r.key !== "string" || !KEY.test(r.key) || seenSupply.has(r.key) || !level || percent === undefined || !name) continue;
    seenSupply.add(r.key);
    supplies.push({ key: r.key, name, level, percent });
    if (supplies.length >= MAX_ROWS) break;
  }
  if (trays.length === 0 && supplies.length === 0) return null;
  return { trays, supplies };
}
