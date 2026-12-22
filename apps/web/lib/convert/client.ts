import { stageLargeFile, type StageDeps } from "@/lib/pdf/direct-upload";
import { extensionOf, isHeic, officeExtensionOf, pdfNameFor, type FileKind } from "./file-kind";
import type { PictureOptions } from "./image-layout";

/**
 * Browser side: any printable file -> a PDF File, before the print form's normal PDF flow (preview, page count, Type 3 check,
 * upload) runs on it.
 * - Pictures and text: converted here, in the browser. HEIC (iPhone photos) is decoded natively where the browser can (Safari),
 *   else with heic-to (libheif compiled to WebAssembly), loaded only for that case. No picture is decoded on the server.
 * - Office files: uploaded to the print server, then converted by the school's own print agent with LibreOffice (never by the website
 *   process, which runs as SYSTEM); this module waits for the PDF (lib/convert/conversions.ts).
 */

export type ConvertResult = { ok: true; file: File; stagedPath?: string } | { ok: false; reason: string };

/** The "Preparing..." line shown while a file is being converted. */
export function convertingLabel(kind: FileKind): string {
  if (kind === "office") return "Converting to PDF on the print server... (up to a minute)";
  if (kind === "text") return "Preparing the text...";
  return "Preparing the picture...";
}

async function canDecode(blob: Blob): Promise<boolean> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth > 0;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A picture the browser can draw: the file itself, or for HEIC outside Safari a JPEG made from it here. Kept by the form so
 * changing the picture options does not decode it again.
 */
export async function drawablePicture(file: File): Promise<{ ok: true; picture: Blob } | { ok: false; reason: string }> {
  if (!isHeic(file)) return { ok: true, picture: file };
  if (await canDecode(file)) return { ok: true, picture: file };
  try {
    const { heicTo } = await import("heic-to/next");
    return { ok: true, picture: await heicTo({ blob: file, type: "image/jpeg", quality: 0.92 }) };
  } catch {
    return { ok: false, reason: "Printio could not read this photo. On an iPhone, set Settings > Camera > Formats to Most Compatible, or share it as JPG." };
  }
}

export async function pictureFileToPdf(picture: Blob, originalName: string, opts: PictureOptions): Promise<ConvertResult> {
  try {
    const { pictureToPdf } = await import("./image-to-pdf");
    const pdf = await pictureToPdf(picture, opts);
    return { ok: true, file: new File([pdf as BlobPart], pdfNameFor(originalName), { type: "application/pdf" }) };
  } catch (err) {
    if (err instanceof Error && err.message === "decode") {
      return { ok: false, reason: "This browser could not open the picture. Save it as JPG or PNG and try again." };
    }
    return { ok: false, reason: err instanceof Error ? err.message : "Printio could not prepare this picture." };
  }
}

export async function textFileToPdf(file: File): Promise<ConvertResult> {
  try {
    const { textToPdf } = await import("./text-to-pdf");
    const pdf = await textToPdf(new Uint8Array(await file.arrayBuffer()));
    return { ok: true, file: new File([pdf as BlobPart], pdfNameFor(file.name), { type: "application/pdf" }) };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "Printio could not prepare this text file." };
  }
}

export interface OfficeDeps {
  getSlot(ext: string, bytes: number): Promise<{ ok: true; path: string; token: string } | { ok: false; error: string }>;
  start(path: string, ext: string): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  status(id: string): Promise<{ status: "pending" } | { status: "failed"; message: string } | { status: "done"; url: string; path: string }>;
  /** Overridable in tests. Defaults to the chunked uploader (lib/files/upload-protocol.ts). */
  upload?: StageDeps["upload"];
  onProgress?: StageDeps["onProgress"];
  wait?: (ms: number) => Promise<void>;
  fetchPdf?: (url: string) => Promise<Blob>;
}

/** Ask again after 1.5 s, then every 2 s; the website gives up on a conversion nobody picked up (about a minute). */
export const POLL_FIRST_MS = 1500;
export const POLL_EVERY_MS = 2000;
/** The browser's own stop: LibreOffice's 60 s limit + the agent's lease + slack. */
export const POLL_MAX_MS = 4 * 60_000;

export async function officeFileToPdf(file: File, deps: OfficeDeps, isCurrent: () => boolean = () => true): Promise<ConvertResult> {
  const ext = officeExtensionOf(file) ?? extensionOf(file.name);
  const staged = await stageLargeFile(file, { getSlot: (bytes) => deps.getSlot(ext, bytes), upload: deps.upload, onProgress: deps.onProgress });
  if (!staged.ok) return { ok: false, reason: staged.error };
  if (!isCurrent()) return { ok: false, reason: "" };
  let started;
  try {
    started = await deps.start(staged.path, ext);
  } catch {
    return { ok: false, reason: "The connection dropped. Try again." };
  }
  if (!started.ok) return { ok: false, reason: started.error };

  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let waited = 0;
  let delay = POLL_FIRST_MS;
  while (waited < POLL_MAX_MS) {
    await wait(delay);
    waited += delay;
    delay = POLL_EVERY_MS;
    if (!isCurrent()) return { ok: false, reason: "" };
    let view;
    try {
      view = await deps.status(started.id);
    } catch {
      continue; // a dropped request: ask again
    }
    if (view.status === "failed") return { ok: false, reason: view.message };
    if (view.status === "done") {
      try {
        const blob = await (deps.fetchPdf ?? defaultFetchPdf)(view.url);
        // The PDF is already on the print server under the member's own staged path: Print reuses it instead of uploading it again.
        return { ok: true, file: new File([blob], pdfNameFor(file.name), { type: "application/pdf" }), stagedPath: view.path };
      } catch {
        return { ok: false, reason: "The converted PDF did not download. Try again." };
      }
    }
  }
  return { ok: false, reason: "Converting this file is taking too long. Save it as PDF and print that instead." };
}

async function defaultFetchPdf(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.blob();
}
