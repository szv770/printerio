import "server-only";
import { PDFDocument } from "pdf-lib";

/** US Letter in PDF points. */
const LETTER = { width: 612, height: 792 };
const TOLERANCE = 2;

function isLetter(w: number, h: number): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;
  return (near(w, LETTER.width) && near(h, LETTER.height)) || (near(w, LETTER.height) && near(h, LETTER.width));
}

/**
 * "Actual size" (More options > Scaling). The printer's PDF reader fits each page to the sheet, so a page that is not
 * Letter would be shrunk or enlarged. Here every such page is placed at 100% in the middle of a Letter sheet (portrait,
 * or landscape for a landscape page), cropped by the sheet edge if it is larger. Letter pages are left alone, and when
 * EVERY page is already Letter nothing is built at all (returns null): label templates are Letter, so they print exactly
 * as they do today. UNPROVEN on the real printer (2026-12-08): relies on the printer printing a Letter page 1:1.
 */
export async function placeAtActualSize(bytes: Uint8Array): Promise<Uint8Array | null> {
  const source = await PDFDocument.load(bytes);
  const pages = source.getPages();
  if (pages.every((p) => isLetter(p.getWidth(), p.getHeight()))) return null;
  const out = await PDFDocument.create();
  for (const [i, page] of pages.entries()) {
    const w = page.getWidth();
    const h = page.getHeight();
    if (isLetter(w, h)) {
      const [copied] = await out.copyPages(source, [i]);
      out.addPage(copied);
      continue;
    }
    const landscape = w > h;
    const sheet = landscape ? { width: LETTER.height, height: LETTER.width } : LETTER;
    if (!page.node.Contents()) {
      // A blank page (no content stream) cannot be embedded: it stays a blank sheet.
      out.addPage([sheet.width, sheet.height]);
      continue;
    }
    const embedded = await out.embedPage(page);
    const target = out.addPage([sheet.width, sheet.height]);
    target.drawPage(embedded, { x: (sheet.width - w) / 2, y: (sheet.height - h) / 2, width: w, height: h });
  }
  return out.save();
}
