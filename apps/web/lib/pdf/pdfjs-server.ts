import "server-only";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";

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
  cached = found ? found + sep : null;
  return cached;
}
