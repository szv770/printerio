// Builds the PJL header + framing for sending a PDF straight to a Kyocera
// printer's raw port (TCP 9100). Mappings come from real-printer tests on a
// TASKalfa MZ8500i - see docs/kyocera-raw-print.md. Anything not proven
// returns { ok: false } so the caller can HOLD the job instead of guessing.

/** "dual-left" = two staples on the left edge (not a corner). */
export type StaplePosition = "top-left" | "top-right" | "bottom-left" | "dual-left";

/**
 * EVERY dual-staple / 3-hole-punch combination the printer may be sent. Edit this table (flip `proven`) after a
 * labelled real-printer print; nothing else needs to change. A combination that is not listed, or listed with
 * `proven: false`, is HELD with a plain reason. Portrait pages, long-edge duplex only (booklet, short-edge flip and
 * landscape are never listed). "none" staple = no staple at all; "top-left" = the corner staple (STAPLEOPTION=ONE).
 */
export interface FinishingCombo {
  duplex: boolean;
  staple: "none" | "top-left" | "dual-left";
  punch: boolean;
  proven: boolean;
  /** One line: which labelled print proved it, or why it is pending. */
  proof: string;
}
export const PROVEN_FINISHING_COMBOS: FinishingCombo[] = [
  { duplex: false, staple: "dual-left", punch: false, proven: true, proof: "2026-11-01 labelled print: 2 sheets single-sided gave two staples on the left (OUTBIN=OPTIONFACEDOWN STAPLEOPTION=TWO FINISH=STAPLE)." },
  { duplex: false, staple: "none", punch: true, proven: true, proof: "2026-11-01 labelled print: 3 holes on the left edge of every sheet (OUTBIN=OPTIONFACEDOWN FINISH=KPUNCH)." },
  { duplex: true, staple: "none", punch: true, proven: true, proof: "2026-11-01 labelled print P1: double-sided long edge gave 3 holes on the left (DUPLEX=ON BINDING=LONGEDGE OUTBIN=OPTIONFACEDOWN FINISH=KPUNCH)." },
  { duplex: false, staple: "top-left", punch: true, proven: true, proof: "2026-11-01 labelled print P2: single-sided gave a top-left staple and 3 holes on the left (OUTBIN=OPTIONFACEDOWN STAPLEOPTION=ONE FINISH=KPNCHANDSTPL)." },
  { duplex: true, staple: "dual-left", punch: false, proven: false, proof: "2026-11-01 labelled print P3 did NOT work: double-sided long edge with STAPLEOPTION=TWO gave ONE top-left staple, not two on the left. Held." },
];

/**
 * May a job with this staple/punch be sent double-sided LONG edge without picking an unproven finishing combination?
 * No finishing and the single corner staples (top-left / top-right / bottom-left, mapped on duplex long-edge prints,
 * see buildPjlSettings) are proven; two staples or a punch must be in PROVEN_FINISHING_COMBOS with duplex. Used to
 * decide whether a single-sided job may be turned double-sided for the name stamp on the back.
 */
export function isDuplexFinishingProven(input: { staple?: StaplePosition | null; punch?: boolean }): boolean {
  const staple = input.staple ?? "none";
  const punch = !!input.punch;
  if (staple !== "dual-left" && !punch) return true;
  if (staple !== "none" && staple !== "top-left" && staple !== "dual-left") return false;
  return PROVEN_FINISHING_COMBOS.some((c) => c.duplex && c.proven && c.staple === staple && c.punch === punch);
}


/**
 * UNPROVEN. The PJL line that asks for cardstock (so the printer picks the BYPASS tray, whose configured type is
 * CARDSTOCK; docs/kyocera-raw-print.md "Paper trays as loaded"). The printer LISTS CARDSTOCK among the MEDIATYPE values it
 * accepts, and MEDIATYPE=PLAIN is proven, but a cardstock job has never been seen coming out of the bypass tray (an
 * earlier MEDIATYPE=CARDSTOCK job "never came out", no error shown; possibly it just waited for paper). Test with ONE
 * labelled job before trusting it: `node tools/raw-print/run-cardstock-round.mjs` (load the bypass tray first, the printer
 * WAITS if it is empty). If the real test shows another value is needed, change only this constant.
 */
export const MEDIATYPE_CARDSTOCK_UNPROVEN = "MEDIATYPE=CARDSTOCK";

/**
 * Paper types other than plain. All of them come from the BYPASS (MP) tray, single-sided, with no staple, punch or
 * booklet (labels and transparencies cannot be duplexed or finished; the owner's rule applies the same to cardstock).
 */
export type SpecialMediaType = "cardstock" | "labels" | "transparency";

/**
 * UNPROVEN (2026-12-08). The MEDIATYPE value per paper type, from the values the printer itself lists (PJL INFO, see
 * docs/kyocera-raw-print.md "What the printer says it supports"). Nothing here has been seen working on paper yet: the
 * Kyocera ignored (or waited on) a bare MEDIATYPE=CARDSTOCK PDF job. Test each with one sheet (docs section
 * "Advanced options: one-sheet tests") and change only this table if another value is needed.
 */
export const MEDIATYPE_PJL_UNPROVEN: Record<SpecialMediaType, string> = {
  cardstock: MEDIATYPE_CARDSTOCK_UNPROVEN,
  labels: "MEDIATYPE=LABELS",
  transparency: "MEDIATYPE=TRANSPARENCY",
};

export type InputTray = "bypass" | "tray1" | "tray2" | "tray3" | "tray4";

/**
 * UNPROVEN (2026-12-08). Asking for an input tray by name. The printer's INFO CONFIG names its trays BYPASS, TRAY1..TRAY4,
 * but its INFO VARIABLES list has NO MEDIASOURCE variable, so the printer may ignore this line and keep choosing the tray
 * from PAPER + MEDIATYPE (the docs' working theory). Sent only when the member picks a tray; "Automatic" sends nothing.
 */
export const INPUT_TRAY_PJL_UNPROVEN: Record<InputTray, string> = {
  bypass: "MEDIASOURCE=BYPASS",
  tray1: "MEDIASOURCE=TRAY1",
  tray2: "MEDIASOURCE=TRAY2",
  tray3: "MEDIASOURCE=TRAY3",
  tray4: "MEDIASOURCE=TRAY4",
};

export type OutputTray = "finisher" | "finisher-sub" | "separator" | "left";

/**
 * Output trays offered to members: the sensible subset of the 16 OUTBIN values the printer lists (no mailbox bins KTRAYn,
 * no booklet tray). Only OPTIONFACEDOWN is proven as a tray (every stapled / punched job lands there); the others are
 * UNPROVEN. Staple, punch and booklet choose their own OUTBIN, so an output tray is only sent for a job without finishing.
 */
export const OUTPUT_TRAY_PJL: Record<OutputTray, { line: string; proven: boolean }> = {
  finisher: { line: "OUTBIN=OPTIONFACEDOWN", proven: true },
  "finisher-sub": { line: "OUTBIN=KOPTIONSUBFACEDOWN", proven: false },
  separator: { line: "OUTBIN=KJOBSEPARATOR2FACEDOWN", proven: false },
  left: { line: "OUTBIN=KLEFTTRAYFACEUP", proven: false },
};

/**
 * UNPROVEN (2026-12-08). Colour / black-and-white for a COLOUR printer only (the Shluchim office printer). The Kyocera
 * driver capture sent KCOLORMODE=COLOR / MONO (docs "What the driver sends"); RENDERMODE=COLOR / GRAYSCALE is the
 * standard PJL name. Both lines are sent so whichever the printer's PDF reader honours applies (a printer ignores a
 * variable it does not know). Never sent for a printer that does not declare colour (the main printer), so its jobs
 * stay byte-identical.
 */
export const COLOR_PJL_UNPROVEN: Record<"color" | "mono", string[]> = {
  color: ["RENDERMODE=COLOR", "KCOLORMODE=COLOR"],
  mono: ["RENDERMODE=GRAYSCALE", "KCOLORMODE=MONO"],
};

export interface RawPrintOptions {
  copies: number;
  colorMode: "bw" | "color";
  duplex: boolean;
  jobName: string;
  /** Double-sided only: which edge the sheet flips on. Default "long" (the usual). "short" = BINDING=SHORTEDGE (flip like a notepad); not combinable with a corner staple. Ignored for booklets and single-sided. */
  duplexEdge?: "long" | "short";
  staple?: StaplePosition;
  /** 3-hole punch on the left edge (FINISH=KPUNCH). Only the combinations in PROVEN_FINISHING_COMBOS are sent. */
  punch?: boolean;
  booklet?: boolean;
  /** Only used with booklet; must match how the PDF was imposed. */
  bindingSide?: "left" | "right";
  /** "ledger" = 11x17 sheets (an 11x17 booklet). Without it the printer uses its default paper (letter) and shrinks the pages. Proven by a real booklet print 2026-10-26: PAPER=LEDGER with the booklet settings. */
  paper?: "ledger";
  /** Paper type (MEDIATYPE_PJL_UNPROVEN). Absent = plain: nothing about the paper type is sent (byte-identical to before). Letter only, single-sided, no staple / punch / booklet. */
  mediaType?: SpecialMediaType;
  /** Input tray (INPUT_TRAY_PJL_UNPROVEN). Absent = automatic: nothing sent. */
  inputTray?: InputTray;
  /** Output tray (OUTPUT_TRAY_PJL). Absent = automatic: nothing sent. Not with a staple, punch or booklet. */
  outputTray?: OutputTray;
  /** Colour printers only (COLOR_PJL_UNPROVEN). Absent = nothing sent (every non-colour printer). */
  colorOutput?: "color" | "mono";
  /** Printer feedback: state the printer's default reporting (@PJL USTATUS JOB=ON / DEVICE=ON; see pjl-ustatus.ts). Off by default: the bytes are then identical to before. */
  ustatus?: boolean;
}

import { containsPjlEscape, PJL_ESCAPE_MESSAGE } from "./pjl-escape";

export type PjlSettingsResult = { ok: true; settings: string[] } | { ok: false; reason: string };
export type RawJobResult = { ok: true; bytes: Uint8Array } | { ok: false; reason: string };

const UEL = "\x1b%-12345X";
const MAX_TEXT = 60;

/** Job names/users are member-controlled; keep them from injecting PJL or escape sequences. */
export function sanitizePjlText(input: string): string {
  const s = input.replace(/[^A-Za-z0-9 ._-]/g, "").trim().slice(0, MAX_TEXT).trim();
  return s || "printio";
}

/**
 * A job name that is unique per job: the sanitised title plus a short token (letters and digits only), 60 characters at
 * most. The token survives truncation of a long title, so the printer's JOB END message can be matched to exactly one job.
 */
export function uniquePjlJobName(title: string, token: string): string {
  const t = token.replace(/[^A-Za-z0-9]/g, "").slice(0, 16);
  const base = sanitizePjlText(title);
  if (!t) return base;
  return `${base.slice(0, MAX_TEXT - 1 - t.length).trim()} ${t}`;
}

function findFinishingCombo(o: RawPrintOptions): { ok: true } | { ok: false; reason: string } {
  const staple = o.staple ?? "none";
  if (o.punch && staple === "dual-left") return { ok: false, reason: "hole punch together with two staples is not supported" };
  if (o.duplex && o.duplexEdge === "short") return { ok: false, reason: "hole punch or two staples together with a short-edge flip is not supported" };
  if (staple !== "none" && staple !== "dual-left" && staple !== "top-left") return { ok: false, reason: "this finishing combination is not supported" };
  const hit = PROVEN_FINISHING_COMBOS.find((c) => c.duplex === o.duplex && c.punch === !!o.punch && c.staple === staple);
  if (!hit) return { ok: false, reason: "this finishing combination is not supported" };
  if (!hit.proven) return { ok: false, reason: "this finishing combination is not tested on this printer yet" };
  return { ok: true };
}

export function buildPjlSettings(o: RawPrintOptions): PjlSettingsResult {
  if (!Number.isInteger(o.copies) || o.copies < 1 || o.copies > 999) {
    return { ok: false, reason: `invalid copies: ${o.copies}` };
  }
  const settings: string[] = [];

  if (o.mediaType) {
    if (!(o.mediaType in MEDIATYPE_PJL_UNPROVEN)) return { ok: false, reason: `unknown paper type: ${String(o.mediaType)}` };
    if (o.booklet) return { ok: false, reason: `booklet together with ${o.mediaType} is not supported` };
    if (o.paper === "ledger") return { ok: false, reason: `${o.mediaType} is only loaded in Letter size` };
    if (o.duplex) return { ok: false, reason: `${o.mediaType} is printed single-sided only` };
    if (o.staple || o.punch) return { ok: false, reason: `${o.mediaType} cannot be stapled or punched` };
  }
  if (o.inputTray && !(o.inputTray in INPUT_TRAY_PJL_UNPROVEN)) return { ok: false, reason: `unknown input tray: ${String(o.inputTray)}` };
  if (o.outputTray) {
    if (!(o.outputTray in OUTPUT_TRAY_PJL)) return { ok: false, reason: `unknown output tray: ${String(o.outputTray)}` };
    if (o.booklet || o.staple || o.punch) return { ok: false, reason: "an output tray cannot be chosen together with a staple, punch or booklet" };
  }
  if (o.colorOutput && o.colorOutput !== "color" && o.colorOutput !== "mono") return { ok: false, reason: "unknown colour setting" };

  if (o.booklet) {
    if (o.bindingSide !== "left" && o.bindingSide !== "right") {
      return { ok: false, reason: "booklet needs a binding side" };
    }
    if (o.staple) {
      return { ok: false, reason: "booklet together with a separate staple is not supported" };
    }
    if (o.punch) {
      return { ok: false, reason: "booklet together with hole punch is not supported" };
    }
    // Proven 2026-10-19 (E1 left, F1 right): the PDF is imposed for the binding side
    // (mirrored for right) in normal sheet order; the printer setting is the same for both.
    // KREVERSEFOLD scrambles pages - do not use.
    settings.push("DUPLEX=ON", "BINDING=SHORTEDGE", "OUTBIN=KBOOKLET", "FINISH=KFOLD");
  } else {
    const dual = o.staple === "dual-left";
    if (dual || o.punch) {
      const combo = findFinishingCombo(o);
      if (!combo.ok) return combo;
    }
    if (o.duplex && o.duplexEdge === "short" && o.staple) {
      return { ok: false, reason: "a short-edge flip together with a corner staple is not supported" };
    }
    if (o.duplex) settings.push("DUPLEX=ON", o.duplexEdge === "short" ? "BINDING=SHORTEDGE" : "BINDING=LONGEDGE");
    else settings.push("DUPLEX=OFF");
    if (o.punch) {
      // Proven 2026-11-01: single-sided KPUNCH = 3 holes on the left edge. With a corner staple: KPNCHANDSTPL (pending).
      settings.push("OUTBIN=OPTIONFACEDOWN");
      if (o.staple === "top-left") settings.push("STAPLEOPTION=ONE", "FINISH=KPNCHANDSTPL");
      else settings.push("FINISH=KPUNCH");
    } else if (dual) {
      // Proven 2026-11-01: single-sided, two staples on the left edge.
      settings.push("OUTBIN=OPTIONFACEDOWN", "STAPLEOPTION=TWO", "FINISH=STAPLE");
    } else if (o.staple) {
      // Position map from labelled real-printer tests (portrait page, duplex long edge):
      //   ONE                         -> top-left      (S2, S3)
      //   ONE + KFEEDEDGE=SHORTEDGE   -> top-right     (P1)
      //   ONEOPPOSED                  -> bottom-left   (S1, S4, S5)
      settings.push("OUTBIN=OPTIONFACEDOWN");
      if (o.staple === "top-right") settings.push("KFEEDEDGE=SHORTEDGE");
      settings.push(o.staple === "bottom-left" ? "STAPLEOPTION=ONEOPPOSED" : "STAPLEOPTION=ONE", "FINISH=STAPLE");
    }
  }

  if (o.outputTray) settings.push(OUTPUT_TRAY_PJL[o.outputTray].line);
  if (o.paper === "ledger") settings.push("PAPER=LEDGER");
  if (o.mediaType) settings.push(MEDIATYPE_PJL_UNPROVEN[o.mediaType]);
  if (o.inputTray) settings.push(INPUT_TRAY_PJL_UNPROVEN[o.inputTray]);
  if (o.colorOutput) settings.push(...COLOR_PJL_UNPROVEN[o.colorOutput]);
  settings.push(`QTY=${o.copies}`);
  // KCOLORMODE=MONO is deliberately NOT sent: unverified on the printer, and the web form stores colour as
  // "bw" by default, which would turn staff prints grey. Add it back only after a labelled test proves it.
  return { ok: true, settings };
}

export function buildRawJob(o: RawPrintOptions, pdf: Uint8Array): RawJobResult {
  const s = buildPjlSettings(o);
  if (!s.ok) return s;
  // Defence in depth (security review F1): a document carrying a UEL would let its own bytes run PJL on the
  // printer. Callers already refuse such files earlier; this makes it impossible to build the job at all.
  if (containsPjlEscape(pdf)) throw new Error(PJL_ESCAPE_MESSAGE);
  const name = sanitizePjlText(o.jobName);
  // Only the printer's own defaults (JOB and DEVICE messages on): PAGE/TIMED/VERBOSE are never set, the Kyocera remembers them.
  const ustatus = o.ustatus ? "@PJL USTATUS JOB=ON\r\n@PJL USTATUS DEVICE=ON\r\n" : "";
  let head = `${UEL}@PJL\r\n${ustatus}@PJL JOB NAME="${name}"\r\n`;
  for (const line of s.settings) head += `@PJL SET ${line}\r\n`;
  head += "@PJL ENTER LANGUAGE=PDF\r\n";
  const tail = `\r\n${UEL}@PJL EOJ NAME="${name}"\r\n${UEL}`;
  const enc = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0) & 0xff);
  const h = enc(head);
  const t = enc(tail);
  const bytes = new Uint8Array(h.length + pdf.length + t.length);
  bytes.set(h, 0);
  bytes.set(pdf, h.length);
  bytes.set(t, h.length + pdf.length);
  return { ok: true, bytes };
}
