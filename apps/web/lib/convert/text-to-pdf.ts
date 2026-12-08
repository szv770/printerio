import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";
import { drawShaped, widthOfShaped } from "@/lib/booklet/shaped";
import { DAVID_LIBRE_REGULAR_BASE64 } from "@/lib/booklet/fonts/david-libre-regular";
import { LETTER } from "./image-layout";
import { decodeText, drawablePieces, layoutText } from "./text-layout";

/**
 * A plain text file -> Letter pages, in David Libre (Hebrew and Latin, the booklet font already in the repo), 11 pt with
 * three-quarter-inch margins. Hebrew lines are right to left and right-aligned (lib/booklet/bidi.ts). Runs in the browser
 * (imported lazily by the print form) and in tests.
 */
export const TEXT_FONT_SIZE = 11;
export const TEXT_LINE_HEIGHT = 15;
export const TEXT_MARGIN_PT = 54;
/** A safety stop: a runaway or binary "text" file must not become thousands of pages. */
export const TEXT_MAX_PAGES = 500;

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function textToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const text = decodeText(bytes);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fromBase64(DAVID_LIBRE_REGULAR_BASE64), { subset: true });
  const size = TEXT_FONT_SIZE;
  const x0 = TEXT_MARGIN_PT;
  const x1 = LETTER.width - TEXT_MARGIN_PT;
  const top = LETTER.height - TEXT_MARGIN_PT - size;
  const linesPerPage = Math.floor((LETTER.height - 2 * TEXT_MARGIN_PT) / TEXT_LINE_HEIGHT);
  const measure = (s: string) => widthOfShaped(font, s, size);
  const pages = layoutText(text, { maxWidth: x1 - x0, linesPerPage, measure });
  if (pages.length > TEXT_MAX_PAGES) throw new Error(`This text file would print as ${pages.length} pages; the most is ${TEXT_MAX_PAGES}.`);
  const ink = rgb(0, 0, 0);
  for (const lines of pages) {
    const page = doc.addPage([LETTER.width, LETTER.height]);
    lines.forEach((line, i) => {
      if (line.text.trim() === "") return;
      const y = top - i * TEXT_LINE_HEIGHT;
      const pieces = drawablePieces(line).map((p) => ({ p, w: widthOfShaped(font, p, size) }));
      const width = pieces.reduce((s, r) => s + r.w, 0);
      let x = line.dir === "rtl" ? x1 - width : x0;
      for (const r of pieces) {
        drawShaped(page, r.p, { x, y, size, font, color: ink });
        x += r.w;
      }
    });
  }
  return await doc.save();
}
