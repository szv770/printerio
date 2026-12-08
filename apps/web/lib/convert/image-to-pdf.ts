import { layoutPicture, renderSize, type PictureOptions } from "./image-layout";

/**
 * Browser only: one picture -> a one-page PDF, laid out by lib/convert/image-layout.ts.
 *
 * Decoded through an <img>, not createImageBitmap: browsers apply the photo's EXIF orientation to images by default
 * (CSS image-orientation: from-image; Chrome 81+, Safari 13.1+, Firefox 77+), so naturalWidth/naturalHeight and drawImage
 * are already the right way up and a phone photo taken sideways prints upright. Drawn onto a white canvas (a transparent PNG
 * gets white, not black) and embedded as JPEG, whatever the source format (WebP, PNG, HEIC decoded by Safari).
 *
 * Throws "decode" when the browser cannot read the picture (HEIC outside Safari): the caller then asks the server.
 */
export class PictureDecodeError extends Error {
  constructor() {
    super("decode");
  }
}

async function decode(blob: Blob): Promise<{ img: HTMLImageElement; done: () => void }> {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new PictureDecodeError();
  }
  if (!img.naturalWidth || !img.naturalHeight) {
    URL.revokeObjectURL(url);
    throw new PictureDecodeError();
  }
  return { img, done: () => URL.revokeObjectURL(url) };
}

export async function pictureToPdf(picture: Blob, opts: PictureOptions): Promise<Uint8Array> {
  const { img, done } = await decode(picture);
  try {
    const layout = layoutPicture(img.naturalWidth, img.naturalHeight, opts);
    const size = renderSize(layout);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser could not prepare the picture.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingQuality = "high";
    const { sx, sy, sw, sh } = layout.crop;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size.width, size.height);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    canvas.width = 0; // let a phone browser free the pixels now
    if (!jpeg) throw new Error("This browser could not prepare the picture.");

    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    const embedded = await doc.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
    const page = doc.addPage([layout.page.width, layout.page.height]);
    page.drawImage(embedded, layout.dest);
    return await doc.save();
  } finally {
    done();
  }
}
