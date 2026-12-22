/**
 * Saved print presets: each person's own named sets of Print page choices (owner, 2026-12-18). Pure (no I/O) so the
 * server actions, the Print page and the home page agree. A preset is the "Print again" shape without a page range,
 * so applying one goes through the same start-choices path (lib/print-start-choices.ts) and the same settling rules.
 */
import { isMediaType } from "@printio/shared";
import type { PrintAgainFormChoices } from "@/lib/jobs/print-again";

export const MAX_PRESETS = 8;
export const MAX_PRESET_NAME = 40;
const MAX_COPIES = 999;

export type PresetChoices = Omit<PrintAgainFormChoices, "pageRange">;

export interface PrintPreset {
  id: string;
  name: string;
  choices: PresetChoices;
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

/** A stored (or posted) settings object -> clean choices, or null when it is not an object at all. Unknown or bad
 *  values fall back to the plain default for that one choice, never to something the person did not pick. */
export function parsePresetSettings(raw: unknown): PresetChoices | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const copies = typeof r.copies === "number" && Number.isInteger(r.copies) && r.copies >= 1 && r.copies <= MAX_COPIES ? r.copies : 1;
  const paper = typeof r.paper === "string" && isMediaType(r.paper) ? r.paper : "plain";
  const paperSize = typeof r.paperSize === "string" && /^[a-z0-9]{1,20}$/i.test(r.paperSize) ? r.paperSize.toLowerCase() : "letter";
  return {
    profileId: typeof r.profileId === "string" && /^[0-9a-f-]{36}$/i.test(r.profileId) ? r.profileId : null,
    sides: oneOf(r.sides, ["one", "two"] as const, "one"),
    flip: r.flip === "short" ? "short" : null,
    paper,
    staple: oneOf(r.staple, ["none", "top-left", "top-right", "dual-left"] as const, "none"),
    booklet: oneOf(r.booklet, ["none", "left", "right"] as const, "none"),
    copies,
    punch: r.punch === true,
    colorMode: r.colorMode === "color" ? "color" : "bw",
    paperSize,
    bookletFit: r.bookletFit === "keep" ? "keep" : "fill",
    bookletSheet: r.bookletSheet === "tabloid" ? "tabloid" : "letter",
  };
}

/** The preset as "Print again" choices (no page range: a preset never picks pages). */
export function presetAsAgain(c: PresetChoices): PrintAgainFormChoices {
  return { ...c, pageRange: "" };
}

/** A name to start from, in the words the page uses: "28 copies · Two-sided · Booklet". */
export function suggestPresetName(c: PresetChoices): string {
  const parts: string[] = [];
  parts.push(c.copies === 1 ? "1 copy" : `${c.copies} copies`);
  if (c.booklet !== "none") parts.push(c.booklet === "right" ? "Booklet (right)" : "Booklet");
  else parts.push(c.sides === "two" ? "Two-sided" : "One-sided");
  if (c.booklet === "none" && c.staple !== "none") parts.push("Staple");
  if (c.colorMode === "color") parts.push("Colour");
  if (c.paperSize === "11x17" || c.paperSize === "tabloid" || (c.booklet !== "none" && c.bookletSheet === "tabloid")) parts.push("11x17");
  return parts.join(" · ").slice(0, MAX_PRESET_NAME);
}

/** A typed name, trimmed; null when empty or too long. */
export function cleanPresetName(input: unknown): string | null {
  const v = typeof input === "string" ? input.replace(/\s+/g, " ").trim() : "";
  return v.length >= 1 && v.length <= MAX_PRESET_NAME ? v : null;
}
