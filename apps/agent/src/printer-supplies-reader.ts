/**
 * Reads a direct-port printer's paper trays and supplies (toner, staples, waste box...) over SNMP v2c, using the
 * standard Printer MIB (RFC 3805). DISPLAY-ONLY and READ-ONLY: GetNext only, never Set. Any failure or timeout gives null;
 * a value the printer did not report is never invented. UNTESTED on the real Kyocera (docs/kyocera-raw-print.md).
 */
import { levelFromCounts, narrowSuppliesSnapshot, sanitizePrinterDisplay, type SupplyReport, type SuppliesSnapshot, type TrayReport } from "@printio/shared";
import { walk, type SnmpValue, type SnmpVarbind } from "./snmp.js";

/** Printers ship with the read-only community "public"; Printio never uses a write community. */
export const SNMP_COMMUNITY = "public";
/** Whole read (all columns) must finish within this. */
export const SUPPLIES_BUDGET_MS = 3000;

const INPUT = "1.3.6.1.2.1.43.8.2.1"; // prtInputTable entry
const SUPPLY = "1.3.6.1.2.1.43.11.1.1"; // prtMarkerSuppliesTable entry
const COL = {
  inputMax: `${INPUT}.9`,
  inputLevel: `${INPUT}.10`,
  inputMedia: `${INPUT}.12`,
  inputName: `${INPUT}.13`,
  inputDescription: `${INPUT}.18`,
  supplyClass: `${SUPPLY}.4`,
  supplyDescription: `${SUPPLY}.6`,
  supplyMax: `${SUPPLY}.8`,
  supplyLevel: `${SUPPLY}.9`,
} as const;
const RECEPTACLE = 4;
/** Rows read per column at most (narrowSuppliesSnapshot keeps 16). */
const MAX_ROWS_PER_COLUMN = 32;

export interface ReadSuppliesOptions {
  community?: string;
  /** UDP port (default 161); configurable for tests. */
  port?: number;
  budgetMs?: number;
  /** Per-request timeout (default 1000 ms). */
  timeoutMs?: number;
  /** Injectable for tests. */
  walk?: typeof walk;
}

type Column = Map<string, SnmpValue>; // row key -> value

export async function readPrinterSupplies(host: string, opts: ReadSuppliesOptions = {}): Promise<SuppliesSnapshot | null> {
  const doWalk = opts.walk ?? walk;
  const community = opts.community ?? SNMP_COMMUNITY;
  const deadline = Date.now() + (opts.budgetMs ?? SUPPLIES_BUDGET_MS);
  // The printer's hrDeviceIndex, taken from the first row seen, so rows of a second device never mix in.
  let device: string | null = null;

  const column = async (oid: string): Promise<Column | null> => {
    const budgetMs = deadline - Date.now();
    if (budgetMs <= 0) return null;
    const rows: SnmpVarbind[] | null = await doWalk(host, community, oid, { maxRows: MAX_ROWS_PER_COLUMN, timeoutMs: opts.timeoutMs ?? 1000, budgetMs, port: opts.port }).catch(() => null);
    if (!rows) return null;
    const out: Column = new Map();
    for (const r of rows) {
      const suffix = r.oid.slice(oid.length + 1).split(".");
      if (suffix.length !== 2) continue; // rows are .<hrDeviceIndex>.<row>
      const [dev, key] = suffix as [string, string];
      device ??= dev;
      if (dev !== device || !/^[1-9][0-9]?$/.test(key) || out.has(key)) continue;
      out.set(key, r.value);
    }
    return out;
  };

  try {
    // Sequential, so a small printer is never flooded; each walk gets what is left of the budget.
    const cols: Record<keyof typeof COL, Column> = {} as Record<keyof typeof COL, Column>;
    for (const name of Object.keys(COL) as Array<keyof typeof COL>) {
      const c = await column(COL[name]);
      if (!c) return null;
      cols[name] = c;
    }

    const trayKeys = keysOf(cols.inputName, cols.inputDescription, cols.inputLevel, cols.inputMax);
    const trays: TrayReport[] = trayKeys.map((key) => ({
      key,
      printerName: text(cols.inputName.get(key)) ?? text(cols.inputDescription.get(key)) ?? `Tray ${key}`,
      ...levelFromCounts(num(cols.inputLevel.get(key)), num(cols.inputMax.get(key))),
      mediaName: text(cols.inputMedia.get(key)),
    }));
    // prtMarkerSuppliesClass 4 = receptacleThatIsFilled (waste toner box...): its level is free space, so "low" would
    // mean "nearly full". Those rows are left out so a low level always means "running out".
    const supplyKeys = keysOf(cols.supplyDescription, cols.supplyLevel, cols.supplyMax).filter((key) => num(cols.supplyClass.get(key)) !== RECEPTACLE);
    const supplies: SupplyReport[] = supplyKeys.map((key) => ({
      key,
      name: text(cols.supplyDescription.get(key)) ?? `Supply ${key}`,
      ...levelFromCounts(num(cols.supplyLevel.get(key)), num(cols.supplyMax.get(key))),
    }));
    return narrowSuppliesSnapshot({ trays, supplies });
  } catch {
    return null;
  }
}

function keysOf(...cols: Column[]): string[] {
  const keys = new Set<string>();
  for (const c of cols) for (const k of c.keys()) keys.add(k);
  return [...keys].sort((a, b) => Number(a) - Number(b));
}

/** An INTEGER (or Gauge) value, else NaN (levelFromCounts turns NaN into "unknown"). */
function num(v: SnmpValue | undefined): number {
  return v && (v.type === "integer" || v.type === "gauge32") ? v.value : NaN;
}

/** A printable OCTET STRING value (control characters removed), else null, so an unprintable name falls back to `Tray <key>`. */
function text(v: SnmpValue | undefined): string | null {
  if (!v || v.type !== "octets") return null;
  return sanitizePrinterDisplay(v.value.toString("utf8")) ?? null;
}
