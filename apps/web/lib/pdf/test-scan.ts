// Test helper: builds a PDF whose pages are ONE full-page image (like a scan), with dark ink only inside a given
// rectangle (in page fractions, origin top-left). No native code: the PNG is encoded by hand with zlib.
import { deflateSync } from "node:zlib";
import { PDFDocument, PDFRawStream, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from "pdf-lib";

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
/** 8-bit grayscale PNG, `ink` decides each pixel (0 = black, 255 = white). */
export function grayPng(w: number, h: number, pixel: (x: number, y: number) => number): Uint8Array {
  const raw = new Uint8Array((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = pixel(x, y);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
}

export interface ScanPage {
  width: number;
  height: number;
  /** Where the ink is, as fractions of the page, origin top-left. null = a blank white scan. */
  ink: { x0: number; y0: number; x1: number; y1: number } | null;
}

export async function scanPdf(pages: ScanPage[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const p of pages) {
    const pxW = 200;
    const pxH = Math.round((200 * p.height) / p.width);
    const png = grayPng(pxW, pxH, (x, y) => {
      if (!p.ink) return 255;
      const fx = x / pxW;
      const fy = y / pxH;
      return fx >= p.ink.x0 && fx <= p.ink.x1 && fy >= p.ink.y0 && fy <= p.ink.y1 ? 20 : 255;
    });
    const img = await doc.embedPng(png);
    const page = doc.addPage([p.width, p.height]);
    page.drawImage(img, { x: 0, y: 0, width: p.width, height: p.height });
  }
  return doc.save();
}

// CCITT Group 3 (Modified Huffman, K=0) code words for runs that are multiples of 64 px: a make-up code, then the
// terminating code for 0. Black-and-white archival scans are CCITT or JBIG2, which pdf.js 6 decodes only through wasm.
const MH_WHITE: Record<number, string> = { 0: "00110101", 64: "11011", 128: "10010", 192: "010111", 256: "0110111", 320: "00110110", 384: "00110111", 448: "01100100", 512: "01100101" };
const MH_BLACK: Record<number, string> = { 0: "0000110111", 64: "0000001111", 128: "000011001000", 192: "000011001001", 256: "000001011011", 320: "000000110011", 384: "000000110100", 448: "000000110101", 512: "0000001101100" };
const CCITT_COLUMNS = 512;
const CELL = CCITT_COLUMNS / 8;

function mhRow(cells: boolean[]): string {
  let bits = "";
  let black = false;
  let i = 0;
  for (;;) {
    let run = 0;
    while (i < cells.length && cells[i] === black) (run += CELL, i++);
    const codes = black ? MH_BLACK : MH_WHITE;
    bits += (run > 0 ? codes[run]! : "") + codes[0]!;
    if (i >= cells.length) return bits;
    black = !black;
  }
}

export interface CcittScanPage {
  width: number;
  height: number;
  /** Ink as fractions of the page, origin top-left (x snaps to eighths of the width), drawn as lines of text. */
  ink: { x0: number; y0: number; x1: number; y1: number } | null;
  /** A small printed (vector) mark on top of the scan, e.g. a page number or a library stamp, in PDF points. */
  mark?: { x: number; y: number; width: number; height: number };
  /** Image bytes no decoder accepts (labelled JBIG2), like a damaged scan. */
  corrupt?: boolean;
}

/** Scans stored the way old black-and-white scans usually are: one full-page CCITT fax image per page. */
export async function ccittScanPdf(pages: CcittScanPage[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const p of pages) {
    const rows = Math.round((CCITT_COLUMNS * p.height) / p.width);
    let bits = "";
    for (let y = 0; y < rows; y++) {
      const fy = y / rows;
      const line = !!p.ink && fy >= p.ink.y0 && fy <= p.ink.y1 && y % 16 < 10;
      bits += mhRow(Array.from({ length: 8 }, (_, c) => line && (c + 0.5) / 8 >= p.ink!.x0 && (c + 0.5) / 8 <= p.ink!.x1));
    }
    bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
    const data = p.corrupt ? new Uint8Array(64).fill(0xa5) : Uint8Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
    const dict = doc.context.obj({
      Type: "XObject",
      Subtype: "Image",
      Width: CCITT_COLUMNS,
      Height: rows,
      ColorSpace: "DeviceGray",
      BitsPerComponent: 1,
      ...(p.corrupt ? { Filter: "JBIG2Decode" } : { Filter: "CCITTFaxDecode", DecodeParms: { K: 0, Columns: CCITT_COLUMNS, Rows: rows } }),
    });
    const ref = doc.context.register(PDFRawStream.of(dict, data));
    const page = doc.addPage([p.width, p.height]);
    const name = page.node.newXObject("Scan", ref);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(p.width, 0, 0, p.height, 0, 0), drawObject(name), popGraphicsState());
    if (p.mark) page.drawRectangle(p.mark);
  }
  return doc.save();
}
