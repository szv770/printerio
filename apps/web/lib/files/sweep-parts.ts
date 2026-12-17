import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { FILE_BUCKETS } from "@/lib/files/paths";

/**
 * Deletes abandoned partial uploads from the print server's disk, so it does not slowly fill up (owner, 2026-12-17).
 *
 * The file store (lib/files/store.ts) writes two kinds of "*.part" file next to a file's final path:
 *  - `<key>.part`: a chunked browser upload in progress (appendChunk); renamed into place when the last chunk arrives;
 *  - `<key>.<uuid>.part`: a one-shot upload being written; renamed into place a moment later.
 * One that is still there a day later belongs to an upload that was given up (tab closed, phone lost signal, crash).
 *
 * Only `<root>/<bucket>/...` is walked (never the root itself, never another folder on the drive). Symbolic links are
 * never followed or deleted (lstat), and every run is capped so it cannot take long on a big disk.
 */

export const PART_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Keys are at most a handful of folders deep (org/<org>/jobs/<job>/<file>); deeper is not ours. */
const MAX_DEPTH = 8;

export interface PartSweepOptions {
  now: Date;
  /** Max .part files deleted per run (default 500). */
  maxDeletes?: number;
  /** Max folders read per run (default 5000). */
  maxFolders?: number;
}

export interface PartSweepResult {
  partsDeleted: number;
  bytesFreed: number;
  /** True when a cap stopped the pass early; the next run continues. */
  truncated: boolean;
}

export async function sweepAbandonedParts(roots: readonly string[], options: PartSweepOptions): Promise<PartSweepResult> {
  const cutoffMs = options.now.getTime() - PART_MAX_AGE_MS;
  let deletesLeft = options.maxDeletes ?? 500;
  let foldersLeft = options.maxFolders ?? 5000;
  const result: PartSweepResult = { partsDeleted: 0, bytesFreed: 0, truncated: false };

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH) return;
    if (foldersLeft <= 0 || deletesLeft <= 0) {
      result.truncated = true;
      return;
    }
    foldersLeft -= 1;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // gone, or not readable: nothing to do here
    }
    for (const e of entries) {
      if (deletesLeft <= 0) {
        result.truncated = true;
        return;
      }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
      } else if (e.isFile() && e.name.endsWith(".part")) {
        try {
          const s = await lstat(full);
          if (!s.isFile() || s.mtimeMs > cutoffMs) continue;
          await rm(full, { force: true });
          deletesLeft -= 1;
          result.partsDeleted += 1;
          result.bytesFreed += s.size;
        } catch {
          /* removed meanwhile, or locked: the next run tries again */
        }
      }
    }
  }

  for (const root of roots) {
    for (const bucket of FILE_BUCKETS) {
      await walk(path.resolve(root, bucket), 0);
    }
  }
  return result;
}
