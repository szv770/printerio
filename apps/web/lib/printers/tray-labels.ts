/**
 * Admin names for paper trays (printers.tray_labels, migration 0060): sanitizing what an admin typed, and guessing a name
 * from the printer's own tray name. Display only.
 */

export const TRAY_LABEL_MAX = 40;
const TRAY_KEY = /^[1-9][0-9]?$/;
const MAX_TRAYS = 16;
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g;

/** Trimmed, control and direction characters removed, spaces collapsed, at most 40 characters. "" = no name. */
export function sanitizeTrayLabel(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.replace(CONTROL, "").replace(/\s+/g, " ").trim().slice(0, TRAY_LABEL_MAX).trim();
}

export function isTrayKey(key: string): boolean {
  return TRAY_KEY.test(key);
}

/**
 * The tray_labels to store after an admin saved the form. Only keys of trays in the latest snapshot (and of a valid shape)
 * are changed; an empty field removes that tray's name; names for trays the printer did not report this time are kept.
 */
export function mergeTrayLabels(
  current: unknown,
  snapshotKeys: ReadonlyArray<string>,
  submitted: ReadonlyMap<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof current === "object" && current !== null && !Array.isArray(current)) {
    for (const [k, v] of Object.entries(current as Record<string, unknown>)) {
      const clean = sanitizeTrayLabel(v);
      if (isTrayKey(k) && clean) out[k] = clean;
    }
  }
  const allowed = new Set(snapshotKeys.filter(isTrayKey));
  for (const [k, v] of submitted) {
    if (!allowed.has(k)) continue;
    const clean = sanitizeTrayLabel(v);
    if (clean) out[k] = clean;
    else delete out[k];
  }
  const keys = Object.keys(out).slice(0, MAX_TRAYS);
  return Object.fromEntries(keys.map((k) => [k, out[k]!]));
}

/**
 * A guess for one school's Kyocera trays from the printer's own tray name (shown as a placeholder, never saved by itself).
 * Null when there is no guess.
 */
export function suggestTrayLabel(printerName: string): string | null {
  const n = printerName.trim().toLowerCase().replace(/\s+/g, " ");
  if (/^cassette ?1$/.test(n)) return "Booklet paper (Letter, long edge)";
  if (/^cassette ?2$/.test(n)) return "Ledger (11x17)";
  if (/^cassette ?[34]$/.test(n)) return "Letter";
  if (/^(mp ?tray|mpt|multi-?purpose tray|bypass( tray)?|manual feed)$/.test(n)) return "Cardstock (bypass)";
  return null;
}
