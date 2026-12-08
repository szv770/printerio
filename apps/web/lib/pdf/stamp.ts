import "server-only";
import { PDFDocument, StandardFonts, degrees, grayscale, type PDFFont, type PDFPage } from "pdf-lib";
import type { StampStrength } from "@/lib/jobs/user-code";

/** Large enough to read at a glance (the owner found 6.5 pt too small), still faint and in the corner so it does not compete with content. */
export const STAMP_FONT_SIZE_PT = 9;
/** Distance from the visible bottom and right edges (bottom-right is clear of top-left / top-right staples). Outside any normal document margin (>= 0.5in) and the printer's unprintable edge. */
export const STAMP_INSET_PT = 20;
/** Fill grey levels (0 black .. 1 white). */
export const STAMP_GREY: Record<StampStrength, number> = { light: 0.6, medium: 0.4, strong: 0.2 };

function cleanText(text: string): string {
  // A standard font only draws WinAnsi; keep printable ASCII and drop the rest so a stray character can never throw.
  return text.replace(/[^\x20-\x7e]/g, "").trim();
}

/** The page's visible box in unrotated user space: CropBox when present (pdf-lib falls back to MediaBox), clipped to the MediaBox. */
function visibleBox(page: PDFPage) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const left = Math.max(media.x, crop.x);
  const bottom = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  if (right - left > 1 && top - bottom > 1) return { left, bottom, right, top };
  return { left: media.x, bottom: media.y, right: media.x + media.width, top: media.y + media.height };
}

function rotationOf(page: PDFPage): number {
  return ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
}

/** Size of the page as the viewer / printer shows it (a /Rotate of 90 or 270 swaps width and height). */
function displaySize(page: PDFPage): { width: number; height: number } {
  const box = visibleBox(page);
  const rotation = rotationOf(page);
  const w = box.right - box.left;
  const h = box.top - box.bottom;
  return rotation === 90 || rotation === 270 ? { width: h, height: w } : { width: w, height: h };
}

/** Draws the stamp in the visually bottom-right corner of one page. Page sizes, boxes and /Rotate are untouched. */
function drawStamp(page: PDFPage, font: PDFFont, text: string, strength: StampStrength) {
  const box = visibleBox(page);
  const rotation = rotationOf(page);
  const { width: W } = displaySize(page);

  const textWidth = font.widthOfTextAtSize(text, STAMP_FONT_SIZE_PT);
  // Baseline-left of the text in DISPLAY space (origin bottom-left, y up), so its right edge sits on the inset line.
  const dx = Math.max(STAMP_INSET_PT / 2, W - STAMP_INSET_PT - textWidth);
  const dy = STAMP_INSET_PT;

  // Display space -> unrotated user space. /Rotate turns the page clockwise when shown.
  let x: number;
  let y: number;
  switch (rotation) {
    case 90:
      x = box.right - dy;
      y = box.bottom + dx;
      break;
    case 180:
      x = box.right - dx;
      y = box.top - dy;
      break;
    case 270:
      x = box.left + dy;
      y = box.top - dx;
      break;
    default:
      x = box.left + dx;
      y = box.bottom + dy;
  }

  page.drawText(text, {
    x,
    y,
    size: STAMP_FONT_SIZE_PT,
    font,
    color: grayscale(STAMP_GREY[strength]),
    rotate: degrees(rotation),
  });
}

/**
 * Stamps `text` small and grey in the visually bottom-right corner of page 1 only. Everything else is untouched:
 * page count, page sizes, boxes and /Rotate stay as they were (the text is just appended to page 1's content,
 * which pdf-lib wraps in q/Q so a content stream with a leftover transform cannot misplace it).
 *
 * Call it on the FINAL file to be printed (after page range, padding and booklet imposition), so "page 1" is the
 * first sheet side that comes out of the printer. Returns the input bytes untouched when there is nothing to stamp.
 * Throws on a PDF pdf-lib cannot load/save; the caller decides whether to print without the stamp.
 * Used for booklets (page 1 of the imposed file, unchanged) and as the "front" fallback of stampPlacement.
 */
export async function stampFirstPage(
  bytes: Uint8Array,
  opts: { text: string; strength?: StampStrength },
): Promise<Uint8Array> {
  const text = cleanText(opts.text);
  if (!text) return bytes;

  const doc = await PDFDocument.load(bytes);
  if (doc.getPageCount() === 0) return bytes;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  drawStamp(doc.getPage(0), font, text, opts.strength ?? "light");
  return doc.save();
}

/**
 * Where the name stamp goes (owner's decision 2026-12-08: off the fronts, on the back of every sheet).
 * - "none": the paper cannot go double-sided (any paper type other than plain/undefined: labels, cardstock,
 *   transparency, ...). No stamp, and the job stays exactly as asked (single-sided).
 * - "back": a booklet keeps its own placement (page 1 of the imposed file, as before); every other job gets the
 *   stamp on the back of each sheet (stampBacks), a single-sided job being sent double-sided long edge for it.
 * - "front": the old page-1 stamp, for a single-sided job that may not be turned double-sided (the printer cannot
 *   duplex, or duplex + the requested staple/punch is not proven: isDuplexFinishingProven in @printio/shared).
 */
export function stampPlacement(input: {
  duplex: boolean;
  booklet: boolean;
  mediaType?: string | null;
  /** Single-sided jobs only: may this job be sent double-sided? Default true. */
  canTurnDoubleSided?: boolean;
}): "back" | "front" | "none" {
  if (input.mediaType && input.mediaType !== "plain") return "none";
  if (input.booklet || input.duplex) return "back";
  return input.canTurnDoubleSided === false ? "front" : "back";
}

/**
 * Puts the stamp on the back of every sheet. Call it on the FINAL file (after page range and padding; not for booklets).
 * - "single" (single-sided job): after every page, a new page of the same visible size carrying only the stamp. The job
 *   must then be SENT double-sided long edge (the caller records that). 3 pages -> 6, stamps on 2, 4 and 6.
 * - "double" (double-sided job): the stamp goes on every even page (each sheet's back), in that page's own bottom
 *   corner; an odd count gets one more page carrying only the stamp. 3 pages -> 4, stamps on 2 and 4. The printer does
 *   not rotate PDF pages for a short-edge flip, so the page's own bottom is what reads upright when the sheet is flipped.
 * Returns the bytes and how many stamp-only pages were added (the printer counts them as printed sides; they are not
 * charged). An empty text or an empty document returns the input untouched. Throws on a PDF pdf-lib cannot load/save.
 */
export async function stampBacks(
  bytes: Uint8Array,
  opts: { text: string; strength?: StampStrength; sides: "single" | "double" },
): Promise<{ bytes: Uint8Array; pagesAdded: number }> {
  const text = cleanText(opts.text);
  if (!text) return { bytes, pagesAdded: 0 };
  const doc = await PDFDocument.load(bytes);
  const count = doc.getPageCount();
  if (count === 0) return { bytes, pagesAdded: 0 };
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const strength = opts.strength ?? "light";
  // A stamp-only back is an unrotated page the size the front is SHOWN at, so it feeds the same way.
  const backSize = (index: number): [number, number] => {
    const { width, height } = displaySize(doc.getPage(index));
    return [width, height];
  };

  let pagesAdded = 0;
  if (opts.sides === "single") {
    // Backwards, so the indexes still to visit do not move while inserting.
    for (let i = count - 1; i >= 0; i--) {
      drawStamp(doc.insertPage(i + 1, backSize(i)), font, text, strength);
      pagesAdded++;
    }
  } else {
    for (let i = 1; i < count; i += 2) drawStamp(doc.getPage(i), font, text, strength);
    if (count % 2 === 1) {
      drawStamp(doc.addPage(backSize(count - 1)), font, text, strength);
      pagesAdded = 1;
    }
  }
  return { bytes: await doc.save(), pagesAdded };
}
