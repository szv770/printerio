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

/** Draws `text` small and grey in the visually bottom-right corner of `page` (respects /Rotate and the CropBox). */
function drawStamp(page: PDFPage, font: PDFFont, text: string, strength: StampStrength) {
  const box = visibleBox(page);
  const rotation = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  const boxW = box.right - box.left;
  const boxH = box.top - box.bottom;
  // Size of the page as the viewer / printer shows it (a /Rotate of 90 or 270 swaps width and height).
  const W = rotation === 90 || rotation === 270 ? boxH : boxW;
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

/** A blank page the size the given page SHOWS as (rotation applied), for a stamp-only back side. */
function addBlankLike(doc: PDFDocument, like: PDFPage, atIndex: number): PDFPage {
  const box = visibleBox(like);
  const rotation = ((Math.round(like.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  const w = box.right - box.left;
  const h = box.top - box.bottom;
  const size: [number, number] = rotation === 90 || rotation === 270 ? [h, w] : [w, h];
  return doc.insertPage(atIndex, size);
}

/**
 * Stamps `text` small and grey in the visually bottom-right corner of page 1 only. Everything else is untouched:
 * page count, page sizes, boxes and /Rotate stay as they were (the text is just appended to page 1's content,
 * which pdf-lib wraps in q/Q so a content stream with a leftover transform cannot misplace it).
 *
 * Used for booklets (page 1 is the cover sheet) and for jobs that cannot get stamp-only backs (see stampBacks).
 * Call it on the FINAL file to be printed (after page range, padding and booklet imposition), so "page 1" is the
 * first sheet side that comes out of the printer. Returns the input bytes untouched when there is nothing to stamp.
 * Throws on a PDF pdf-lib cannot load/save; the caller decides whether to print without the stamp.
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
 * The owner's rule (docs/PLAN-2026-12-08.md, round 5): the stamp goes on the BACK of every sheet, never the front.
 * - "duplex" (the job already prints double-sided): stamp every back side (pages 2, 4, 6...) on top of what is there.
 *   An odd page count gets one blank last page carrying the stamp, so the last sheet's back has it too.
 * - "single" (the member chose one-sided): a blank stamp-only page after every page; the job must then print
 *   double-sided (the caller records that), so every sheet's front is the member's page and its back is the stamp.
 * Returns how many pages were added; the content pages themselves are never moved, resized or changed except for
 * the stamp text. Returns the input untouched (0 added) when there is nothing to stamp. Throws like stampFirstPage.
 */
export async function stampBacks(
  bytes: Uint8Array,
  opts: { text: string; strength?: StampStrength; mode: "single" | "duplex" },
): Promise<{ bytes: Uint8Array; pagesAdded: number }> {
  const text = cleanText(opts.text);
  if (!text) return { bytes, pagesAdded: 0 };

  const doc = await PDFDocument.load(bytes);
  const count = doc.getPageCount();
  if (count === 0) return { bytes, pagesAdded: 0 };
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const strength = opts.strength ?? "light";
  let pagesAdded = 0;

  if (opts.mode === "single") {
    // Walk from the end so inserting does not shift the pages still to visit.
    for (let i = count - 1; i >= 0; i--) {
      drawStamp(addBlankLike(doc, doc.getPage(i), i + 1), font, text, strength);
      pagesAdded++;
    }
  } else {
    for (let i = 1; i < count; i += 2) drawStamp(doc.getPage(i), font, text, strength);
    if (count % 2 === 1) {
      drawStamp(addBlankLike(doc, doc.getPage(count - 1), count), font, text, strength);
      pagesAdded = 1;
    }
  }
  return { bytes: await doc.save(), pagesAdded };
}
