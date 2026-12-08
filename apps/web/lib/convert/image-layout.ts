/**
 * Where a picture goes on a Letter page: pure math, no browser APIs (lib/convert/image-to-pdf.ts does the drawing).
 *
 * - fit: the whole picture, as large as it fits inside the printable area (the default).
 * - fill: the printable area is covered; the picture's edges that stick out are trimmed (evenly on both sides).
 * - actual: the picture at 96 pixels per inch (a screen's "actual size"); a picture bigger than the page is shrunk to fit,
 *   so nothing is ever cut off without asking.
 * The page turns landscape for a picture wider than it is tall. "Margins" keeps a half-inch white border; without it the picture
 * runs to the paper edge (the printer itself still leaves its own few millimetres unprinted).
 */

export type PictureFit = "fit" | "fill" | "actual";
export interface PictureOptions {
  fit: PictureFit;
  margins: boolean;
}
export const DEFAULT_PICTURE_OPTIONS: PictureOptions = { fit: "fit", margins: true };

/** US Letter in PDF points (1/72 inch). */
export const LETTER = { width: 612, height: 792 } as const;
export const PICTURE_MARGIN_PT = 36;
/** "Actual size": CSS pixels, 96 per inch. */
export const ACTUAL_SIZE_PX_PER_INCH = 96;

export interface PictureLayout {
  page: { width: number; height: number };
  /** Where the (cropped) picture is drawn on the page, in points, origin bottom left. */
  dest: { x: number; y: number; width: number; height: number };
  /** The part of the picture that is drawn, in picture pixels (the whole picture unless "fill" trims it). */
  crop: { sx: number; sy: number; sw: number; sh: number };
  /** "actual" only: the picture was bigger than the page and was shrunk to fit. */
  shrunk: boolean;
}

export function layoutPicture(imageWidth: number, imageHeight: number, opts: PictureOptions): PictureLayout {
  const iw = Math.max(1, imageWidth);
  const ih = Math.max(1, imageHeight);
  const landscape = iw > ih;
  const page = landscape ? { width: LETTER.height, height: LETTER.width } : { width: LETTER.width, height: LETTER.height };
  const m = opts.margins ? PICTURE_MARGIN_PT : 0;
  const aw = page.width - 2 * m;
  const ah = page.height - 2 * m;
  const full = { sx: 0, sy: 0, sw: iw, sh: ih };
  const centered = (w: number, h: number) => ({ x: (page.width - w) / 2, y: (page.height - h) / 2, width: w, height: h });

  if (opts.fit === "fill") {
    const scale = Math.max(aw / iw, ah / ih);
    const sw = Math.min(iw, aw / scale);
    const sh = Math.min(ih, ah / scale);
    return { page, dest: { x: m, y: m, width: aw, height: ah }, crop: { sx: (iw - sw) / 2, sy: (ih - sh) / 2, sw, sh }, shrunk: false };
  }

  const fitScale = Math.min(aw / iw, ah / ih);
  if (opts.fit === "actual") {
    const actual = 72 / ACTUAL_SIZE_PX_PER_INCH;
    const shrunk = actual > fitScale;
    const scale = shrunk ? fitScale : actual;
    return { page, dest: centered(iw * scale, ih * scale), crop: full, shrunk };
  }
  return { page, dest: centered(iw * fitScale, ih * fitScale), crop: full, shrunk: false };
}

/**
 * How many pixels to render the drawn part at: never more than the picture has, and no more than 300 per inch on paper
 * (sharp on the printer, and a phone's 12-48 megapixel photo does not become a 100 MB PDF). Also kept under 16 megapixels,
 * the canvas limit of iPhone Safari.
 */
export function renderSize(layout: PictureLayout, dpi = 300): { width: number; height: number } {
  const { crop, dest } = layout;
  let scale = Math.min(1, (dest.width * dpi) / 72 / crop.sw, (dest.height * dpi) / 72 / crop.sh);
  const maxArea = 16_000_000;
  if (crop.sw * scale * crop.sh * scale > maxArea) scale = Math.sqrt(maxArea / (crop.sw * crop.sh));
  return { width: Math.max(1, Math.round(crop.sw * scale)), height: Math.max(1, Math.round(crop.sh * scale)) };
}
