/**
 * Every paper size Printio knows, with the other names people call it and its measurements, so the Paper size picker can find
 * "Tabloid / Ledger" from "tabloid", "ledger", "11x17", "11 x 17" or "big". A printer offers only the sizes its profile
 * declares (printer_profiles.declared_paper_sizes, any spelling in `declared`) AND that Printio can print today (`printable`).
 * Today that is Letter and Tabloid / Ledger; the rest are listed so another school can switch them on once the printer side
 * (PAPER= in packages/shared/src/pjl.ts) is wired and tested for them.
 */
export interface PaperSize {
  /** The value the print form sends (paperSize); "tabloid" is the 11x17 sheet whatever the printer calls it. */
  id: string;
  label: string;
  /** Measurements, shown under the name. */
  detail: string;
  /** Other names and spellings a search should find it by. */
  aliases: readonly string[];
  /** Spellings an admin may have typed into the printer profile for this size. */
  declared: readonly string[];
  /** Printio can send this size to a printer today. */
  printable: boolean;
}

export const PAPER_SIZES: readonly PaperSize[] = [
  { id: "letter", label: "Letter", detail: "8.5 × 11 in", aliases: ["regular", "normal", "standard", "us letter", "8.5x11"], declared: ["letter"], printable: true },
  {
    id: "tabloid",
    label: "Tabloid / Ledger",
    detail: "11 × 17 in · the same sheet, two names",
    aliases: ["tabloid", "ledger", "11x17", "big", "large", "double letter", "b size"],
    declared: ["11x17", "tabloid", "ledger"],
    printable: true,
  },
  { id: "legal", label: "Legal", detail: "8.5 × 14 in", aliases: ["8.5x14", "long"], declared: ["legal"], printable: false },
  { id: "statement", label: "Statement", detail: "5.5 × 8.5 in", aliases: ["half letter", "5.5x8.5", "invoice"], declared: ["statement"], printable: false },
  { id: "executive", label: "Executive", detail: "7.25 × 10.5 in", aliases: ["7.25x10.5"], declared: ["executive"], printable: false },
  { id: "a4", label: "A4", detail: "210 × 297 mm", aliases: ["european", "international", "210x297"], declared: ["a4"], printable: false },
  { id: "a3", label: "A3", detail: "297 × 420 mm", aliases: ["297x420"], declared: ["a3"], printable: false },
  { id: "a5", label: "A5", detail: "148 × 210 mm", aliases: ["148x210"], declared: ["a5"], printable: false },
  { id: "env10", label: "Envelope #10", detail: "4.125 × 9.5 in", aliases: ["business envelope", "com10", "number 10"], declared: ["com10", "env10"], printable: false },
  { id: "monarch", label: "Envelope Monarch", detail: "3.875 × 7.5 in", aliases: ["envelope", "monarch"], declared: ["monarch"], printable: false },
  { id: "dl", label: "Envelope DL", detail: "110 × 220 mm", aliases: ["envelope", "dl"], declared: ["dl"], printable: false },
  { id: "c5", label: "Envelope C5", detail: "162 × 229 mm", aliases: ["envelope", "c5"], declared: ["c5"], printable: false },
];

/** Lower case, "×"/"by" as "x", no spaces: "11 × 17" and "11 by 17" both become "11x17". */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[×]|\bby\b/g, "x")
    .replace(/[^a-z0-9.#x]+/g, "");
}

/** The sizes a printer offers, in catalog order (Letter first). */
export function offeredPaperSizes(declared: readonly string[]): PaperSize[] {
  const have = new Set(declared.map((d) => d.trim().toLowerCase()));
  return PAPER_SIZES.filter((p) => p.printable && p.declared.some((d) => have.has(d)));
}

/** Does a search match this size? Every word must match the name, an alias or the measurements. Empty matches all. */
export function paperSizeMatches(query: string, p: PaperSize): boolean {
  const words = query.toLowerCase().split(/[\s,]+/).map(norm).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [p.label, p.detail, ...p.aliases, ...p.declared].map(norm);
  return words.every((w) => haystack.some((h) => h.includes(w)));
}

export function paperSizeById(id: string): PaperSize | undefined {
  return PAPER_SIZES.find((p) => p.id === id);
}
