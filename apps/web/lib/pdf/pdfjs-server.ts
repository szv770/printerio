import "server-only";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

let cached: string | null | undefined;

/**
 * The `wasmUrl` for pdf.js on the server: a directory path (Node reads it with fs), or null if the decoders are not
 * installed. Without it pdf.js 6 cannot decode CCITT, JBIG2 or JPEG 2000 images (the usual encodings of black-and-white
 * scans) and draws them as white. A failed decoder start is also cached for the whole process, so one document opened
 * without it breaks those images for every later document: every server-side pdf.js user that renders must pass it.
 */
export function pdfjsServerWasmUrl(): string | null {
  if (cached !== undefined) return cached;
  const dirs: string[] = [];
  try {
    dirs.push(join(dirname(createRequire(join(process.cwd(), "package.json")).resolve("pdfjs-dist/package.json")), "wasm"));
  } catch {
    /* not resolvable from here; try the copy made by scripts/copy-pdfjs-assets.mjs */
  }
  dirs.push(join(process.cwd(), "public", "pdfjs", "wasm"));
  const found = dirs.find((d) => existsSync(join(d, "jbig2.wasm")) && existsSync(join(d, "openjpeg.wasm")));
  cached = found ? toFactoryUrl(found) : null;
  return cached;
}

/**
 * pdf.js throws "Invalid factory url" unless the folder ends in "/" (it joins it with a file name and Node's fs reads
 * it). On Windows the folder comes back with backslashes; adding `path.sep` made it end in "\\", so from 2026-11-29 every
 * Type 3 picture copy failed on the Windows print server and those jobs were held, and booklet fill lost its measurements.
 * Node reads forward-slash paths on Windows too, so always use "/".
 */
export function toFactoryUrl(dir: string): string {
  const slashed = dir.replace(/\\/g, "/");
  return slashed.endsWith("/") ? slashed : slashed + "/";
}
