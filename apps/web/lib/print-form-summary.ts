/**
 * One-line summaries for the print form: the live line above the Print button and the line each closed
 * section shows under its title. Pure and display-only; what is actually sent is decided by print-choices.ts.
 */
import { paperTypeNoun, type PaperTypeId } from "./paper-types";
import type { BookletChoice, SidesChoice, StapleChoice } from "./print-choices";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 pages · 2 copies · double-sided · stapled". Pages are left out until a count is known. */
export function liveSummaryLine(c: {
  pages: number | null;
  copies: number;
  sides: SidesChoice;
  staple: StapleChoice;
  booklet: BookletChoice;
  punch?: boolean;
  /** Double-sided only; "short" is said out loud (long is the usual and stays unsaid). */
  edge?: "long" | "short";
  /** Tabloid is said out loud (Letter is the usual). */
  size?: "letter" | "tabloid";
  /** Special paper is said out loud, in lower case (plain is the usual). */
  paper?: PaperTypeId;
}): string {
  const parts: string[] = [];
  if (c.pages && c.pages > 0) parts.push(plural(c.pages, "page", "pages"));
  parts.push(plural(c.copies, "copy", "copies"));
  if (c.booklet !== "none") {
    parts.push("booklet");
  } else {
    parts.push(c.sides === "two" ? (c.edge === "short" ? "double-sided, short edge" : "double-sided") : "single-sided");
    if (c.staple === "dual-left") parts.push("two staples");
    else if (c.staple !== "none") parts.push("stapled");
    if (c.punch) parts.push("hole punch");
  }
  if (c.size === "tabloid") parts.push("Tabloid / Ledger (11x17)");
  if (c.paper && c.paper !== "plain") parts.push(paperTypeNoun(c.paper));
  return parts.join(" · ");
}

/** Closed "Pages" section: "All pages" or "Pages 1-5, 8 (6 pages)". */
export function summarizePages(rangeText: string, _total: number | null, selected?: number | null): string {
  const text = rangeText.trim();
  if (!text) return "All pages";
  return selected && selected > 0 ? `Pages ${text} (${plural(selected, "page", "pages")})` : `Pages ${text}`;
}

/** Closed "Finishing" section. */
export function summarizeFinishing(c: { staple: StapleChoice; booklet: BookletChoice; punch?: boolean }): string {
  if (c.booklet !== "none") {
    return c.booklet === "right" ? "Booklet, bound on the right" : c.booklet === "left" ? "Booklet, bound on the left" : "Booklet";
  }
  const punch = c.punch ? "hole punch (3 holes, left)" : null;
  const staple = c.staple === "top-left" ? "Staple, top left" : c.staple === "top-right" ? "Staple, top right" : c.staple === "dual-left" ? "Two staples, left" : c.staple === "profile" ? "Staple" : null;
  if (staple) return punch ? `${staple}, ${punch}` : staple;
  if (punch) return "Hole punch (3 holes, left)";
  return "No stapling or booklet";
}

/** Closed "Paper & color" section. */
export function summarizePaperColor(c: { colorMode: "bw" | "color"; paperSize: string }): string {
  return `${c.colorMode === "color" ? "Colour" : "Black & white"}, ${c.paperSize}`;
}

/** Closed "Color" section (paper size and type moved to the quick controls on the main card). */
export function summarizeColor(c: { colorMode: "bw" | "color" }): string {
  return c.colorMode === "color" ? "Colour" : "Black & white";
}

/** Closed "Advanced" section. */
export function summarizeAdvanced(c: { punchAvailable: boolean; punch: boolean }): string {
  if (!c.punchAvailable) return "Saved choices";
  return c.punch ? "Hole punch on" : "Hole punch off";
}

/** Closed "More options" on the Print page: only what is not plain default, so a normal job reads short.
 *  Booklet lives on the main card, so it is not repeated here. */
export function summarizeMoreOptions(c: {
  paperSize?: string | null;
  pages: string;
  colorMode?: "bw" | "color" | null;
  staple: StapleChoice;
  booklet: BookletChoice;
  punch: boolean;
  paperType?: string | null;
}): string {
  const parts: string[] = [];
  if (c.paperSize) parts.push(c.paperSize);
  parts.push(c.pages);
  if (c.colorMode) parts.push(c.colorMode === "color" ? "Colour" : "Black & white");
  if (c.booklet === "none") {
    const finishing = summarizeFinishing({ staple: c.staple, booklet: "none", punch: false });
    parts.push(finishing === "No stapling or booklet" ? "No staple" : finishing);
  }
  if (c.punch) parts.push("Hole punch");
  if (c.paperType) parts.push(c.paperType);
  return parts.join(" · ");
}
