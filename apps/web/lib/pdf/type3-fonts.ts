import { PDFDict, PDFName, type PDFDocument } from "pdf-lib";

/**
 * Type 3 fonts store every letter as a tiny drawing program. Chrome's "Save as PDF" and several HTML-to-PDF
 * tools emit them for web fonts. The Kyocera's built-in PDF reader (the path Printio sends files down) has been
 * seen to stop with "System error. Turn the main power switch off and on." right after receiving such a file
 * (2026-11-15, docs/kyocera-raw-print.md). Printing the same file from a PC works because the Windows driver
 * draws the page first. Until a conversion exists, Printio holds these files instead of risking the printer.
 */
export function hasType3Fonts(doc: PDFDocument): boolean {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const subtype = obj.get(PDFName.of("Subtype"));
    if (subtype === PDFName.of("Type3") && obj.get(PDFName.of("CharProcs"))) return true;
  }
  return false;
}

/**
 * Most pages Printio will turn into a picture copy (lib/pdf/type3-rasterize.ts). The print server is an always-on
 * PC, so this is generous; a page takes well under a second to draw. Longer files are refused with TYPE3_HELD_MESSAGE.
 */
export const PICTURE_COPY_MAX_PAGES = 200;

/** The yellow card on the website upload form: the member chooses before anything is sent. */
export const TYPE3_CHOICE_TITLE = "This PDF's fonts can crash the office printer.";
export const TYPE3_PICTURE_COPY_HINT = "It may look a little softer than the original.";

/** The server's answer to a website upload with Type 3 fonts when the member did not choose the picture copy. */
export const TYPE3_NEEDS_CHOICE_MESSAGE =
  "This PDF's fonts can crash the office printer, so nothing was sent. Choose \"Print as a picture copy\" or choose another file.";

/** One line on the job page when the job printed as a picture copy (PDF_UPLOADED event, printedAsPictures). */
export const PICTURE_COPY_JOB_NOTE = "Printed as a picture copy because the original file could crash the printer. It may look a little softer.";

/**
 * Plain words for the member whose file could not be turned into a picture copy (the last resort: held, or refused
 * in the browser). The first sentence is the why; the rest is written to be copied to whatever made the PDF (often
 * an AI tool or a web page saved as PDF).
 */
export const TYPE3_HELD_MESSAGE =
  "Printio did not print this PDF because its fonts can crash the office printer and it could not be turned into a safe picture copy (it may be too long). " +
  "If an AI made this file, copy this to it: \"Please re-make this PDF so every font is a normal embedded TrueType or OpenType font, not Type 3 and not a variable font. Use a static font such as Arial, Liberation Sans or Times New Roman, keep the page size US Letter, and keep the text as real text.\" " +
  "Or open it in Word or Google Docs and download it as a PDF.";
