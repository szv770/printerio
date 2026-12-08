import type { MediaType } from "@printio/shared";

/**
 * Every paper type the Print page offers, in plain words, so the Paper type picker can find "Labels" from "sticker".
 * Plain is the proven default (nothing about the paper type is sent to the printer). Every other type maps to one of the
 * printer's MEDIATYPE values (MEDIA_TYPES in packages/shared/src/pjl.ts) and is UNPROVEN: none has printed on the real
 * printer yet, so each is shown "New - untested". The printer takes special paper from the bypass tray.
 */
export type PaperTypeId = "plain" | MediaType;

export interface PaperType {
  /** The value the print form sends (paperType). */
  id: PaperTypeId;
  label: string;
  /** How a sentence names it, in lower case ("labels", "colored paper", "cardstock"). */
  noun: string;
  /** What it is, in a few plain words, shown under the name. */
  detail: string;
  /** Other names a search should find it by. */
  aliases: readonly string[];
  /** Has printed on the real printer. Only Plain today. */
  proven: boolean;
  /** Only one side of the sheet can be printed (no double-sided, staple or hole punch). */
  oneSidedOnly: boolean;
}

const t = (id: PaperTypeId, label: string, noun: string, detail: string, aliases: readonly string[], oneSidedOnly = false): PaperType => ({
  id,
  label,
  noun,
  detail,
  aliases,
  proven: id === "plain",
  oneSidedOnly,
});

const CUSTOM: PaperType[] = ([1, 2, 3, 4, 5, 6, 7, 8] as const).map((n) =>
  t(`custom${n}` as MediaType, `Custom type ${n}`, `custom type ${n} paper`, "Set up on the printer's panel", ["custom", `custom ${n}`, "user type"]),
);

export const PAPER_TYPES: readonly PaperType[] = [
  t("plain", "Plain", "plain paper", "Normal copy paper", ["regular", "normal", "standard", "copy paper", "printer paper", "white"]),
  t("labels", "Labels", "labels", "Sticker label sheets", ["label", "sticker", "stickers", "address labels", "avery"], true),
  t("cardstock", "Cardstock", "cardstock", "Thick card", ["card", "card stock", "heavy", "cover stock"]),
  t("thick", "Thick paper", "thick paper", "Heavier than normal paper", ["heavy", "heavyweight", "thick"]),
  t("thinpaper", "Thin paper", "thin paper", "Lighter than normal paper", ["thin", "light", "lightweight", "onion skin"]),
  t("color", "Colored paper", "colored paper", "Paper that is not white", ["colour", "colored", "coloured", "pastel", "tinted"]),
  t("coated", "Coated", "coated paper", "Glossy paper", ["glossy", "gloss", "shiny", "photo", "satin"]),
  t("transparency", "Transparency", "transparencies", "Clear film for overhead projectors", ["clear", "film", "overhead", "acetate", "ohp"], true),
  t("envelope", "Envelope", "envelopes", "Mailing envelopes", ["envelopes", "mail", "letter envelope"], true),
  t("indextabs", "Index tabs", "index tabs", "Tab divider sheets", ["tabs", "dividers", "tab dividers", "index"], true),
  t("letterhead", "Letterhead", "letterhead", "Paper with a printed logo or heading", ["logo", "headed paper", "stationery"]),
  t("preprinted", "Pre-printed", "pre-printed paper", "Forms already printed on", ["forms", "preprinted", "pre printed", "certificates"]),
  t("prepunched", "Pre-punched", "pre-punched paper", "Paper with holes already punched", ["holes", "punched", "three hole", "3 hole", "binder"]),
  t("recycled", "Recycled", "recycled paper", "Recycled paper", ["eco", "green"]),
  t("bond", "Bond", "bond paper", "Strong writing paper", ["bond paper", "writing paper"]),
  t("fine", "Fine", "fine paper", "High-quality paper", ["premium", "quality", "good paper"]),
  t("vellum", "Vellum", "vellum", "Thin, see-through drawing paper", ["tracing", "translucent", "see through", "drafting"]),
  t("rough", "Rough", "rough paper", "Textured paper", ["textured", "texture", "linen", "rough paper"]),
  ...CUSTOM,
];

/** Lower case, letters and digits only. */
function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Does a search match this type? Every word must match the name, an alias or the description. Empty matches all. */
export function paperTypeMatches(query: string, p: Pick<PaperType, "label" | "detail" | "aliases">): boolean {
  const words = query.toLowerCase().split(/[\s,]+/).map(norm).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [p.label, p.detail, ...p.aliases].map(norm);
  return words.every((w) => haystack.some((h) => h.includes(w)));
}

export function paperTypeById(id: string): PaperType | undefined {
  return PAPER_TYPES.find((p) => p.id === id);
}

/** The plain name of a paper type ("Labels"); the id itself if unknown. */
export function paperTypeLabel(id: string): string {
  return paperTypeById(id)?.label ?? id;
}

/** How a sentence names a paper type, in lower case ("labels", "colored paper"); the id itself if unknown. */
export function paperTypeNoun(id: string): string {
  return paperTypeById(id)?.noun ?? id;
}

/** Paper types that can only take print on one side: never double-sided, stapled or hole punched. */
export function isOneSidedOnlyPaper(id: string | null | undefined): boolean {
  return !!id && !!paperTypeById(id)?.oneSidedOnly;
}

/**
 * Paper types that get NO name stamp: the stamp goes on the back of the sheet, and these cannot take print on the back
 * (labels, transparency, envelope, index tabs) or should not be marked (cardstock).
 */
export function skipsNameStamp(id: string | null | undefined): boolean {
  return id === "cardstock" || isOneSidedOnlyPaper(id);
}

