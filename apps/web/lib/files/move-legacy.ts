import "server-only";
import type { FileBucketName } from "@/lib/files/paths";
import { isSafeKey } from "@/lib/files/paths";
import type { FileStore } from "@/lib/files/store";

/**
 * One-time move of files written to Supabase Storage before the print server kept its own (owner, 2026-12-17: "move them
 * over to the PC"). Runs a bounded batch on every daily cleanup until Supabase Storage is empty; each file is written to
 * disk first and only then removed from Supabase, so a failure halfway leaves the old copy in place for the next run.
 * Leftover staged uploads (gateway-intake/) are not worth moving: they are only deleted (they expire after a day anyway).
 */

type Listed = { name: string; id: string | null };
export interface LegacySource {
  list(folder: string, options?: { limit?: number; offset?: number }): Promise<{ data: Listed[] | null; error: { message: string } | null }>;
  download(key: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
  remove(keys: string[]): Promise<{ error: { message: string } | null }>;
}

export type MoveLegacyResult = { moved: number; deleted: number; failed: string[]; truncated: boolean };

const MAX_DEPTH = 6;
const PAGE = 100;

async function walk(src: LegacySource, folder: string, depth: number, out: string[], cap: number): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= cap) return;
  for (let offset = 0; out.length < cap; offset += PAGE) {
    const { data, error } = await src.list(folder, { limit: PAGE, offset });
    if (error || !data || data.length === 0) return;
    for (const entry of data) {
      if (out.length >= cap) return;
      const key = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.id === null) await walk(src, key, depth + 1, out, cap);
      else if (entry.name !== ".emptyFolderPlaceholder") out.push(key);
    }
    if (data.length < PAGE) return;
  }
}

/** Stops starting new files at `stopAt` (ms epoch) so the daily cleanup call stays inside its 2-minute timeout. */
export async function moveLegacyBucket(src: LegacySource, store: FileStore, bucket: FileBucketName, maxFiles: number, stopAt: number = Number.POSITIVE_INFINITY, now: () => number = Date.now): Promise<MoveLegacyResult> {
  const keys: string[] = [];
  await walk(src, "", 0, keys, maxFiles + 1);
  const truncated = keys.length > maxFiles;
  const result: MoveLegacyResult = { moved: 0, deleted: 0, failed: [], truncated };
  const disk = store.bucket(bucket);

  for (const key of keys.slice(0, maxFiles)) {
    if (now() >= stopAt) return { ...result, truncated: true };
    if (!isSafeKey(key)) {
      result.failed.push(key);
      continue;
    }
    if (key.startsWith("gateway-intake/")) {
      if (!(await src.remove([key])).error) result.deleted++;
      continue;
    }
    if ((await disk.size(key)) === null) {
      const { data, error } = await src.download(key);
      if (error || !data) {
        result.failed.push(key);
        continue;
      }
      const written = await disk.upload(key, data);
      if (written.error) {
        result.failed.push(key);
        if (written.error.code === "disk_full") return { ...result, truncated: true };
        continue;
      }
      // Only remove the old copy once the new one reads back at the same size.
      if ((await disk.size(key)) !== data.size) {
        result.failed.push(key);
        continue;
      }
    }
    if (!(await src.remove([key])).error) result.moved++;
    else result.failed.push(key);
  }
  return result;
}
