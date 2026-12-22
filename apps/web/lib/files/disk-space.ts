/**
 * How much room the print server's file drives have left, for Admin > Storage and the admin home's "Needs attention"
 * (owner, 2026-12-17: "the server must not get bloated" - show disk use and warn when free space runs low).
 * The pure part (summarizeDiskSpace) is tested; readDiskSpace does the statfs calls.
 */
import path from "node:path";
import { statfs } from "node:fs/promises";
import { fileRoots } from "./paths";
import { reserveFromEnv } from "./store";

export interface DriveSpace {
  /** The drive or mount the files live on, e.g. "C:\\" (shown to org admins only). */
  drive: string;
  freeBytes: number;
  totalBytes: number;
}

export type DiskLevel = "ok" | "low" | "critical";

export interface DiskSpaceSummary {
  drives: DriveSpace[];
  freeBytes: number;
  totalBytes: number;
  level: DiskLevel;
  /** e.g. "23.4 GB free of 237 GB" */
  text: string;
}

/** Below this much free space (across the file drives) the admin is told, quietly. */
export const LOW_FREE_BYTES = 5 * 1024 ** 3;

export function formatBytes(n: number): string {
  const gb = n / 1024 ** 3;
  if (gb >= 100) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(0, Math.round(n / 1024 ** 2))} MB`;
}

/** critical: within 1 GB of the reserve, where new files stop being saved. low: under LOW_FREE_BYTES. */
export function summarizeDiskSpace(drives: DriveSpace[], reserveBytes: number): DiskSpaceSummary | null {
  const usable = drives.filter((d) => Number.isFinite(d.freeBytes) && Number.isFinite(d.totalBytes) && d.totalBytes > 0);
  if (usable.length === 0) return null;
  const freeBytes = usable.reduce((s, d) => s + Math.max(0, d.freeBytes), 0);
  const totalBytes = usable.reduce((s, d) => s + d.totalBytes, 0);
  const level: DiskLevel =
    freeBytes < reserveBytes + 1024 ** 3 ? "critical" : freeBytes < Math.max(LOW_FREE_BYTES, reserveBytes) ? "low" : "ok";
  return { drives: usable, freeBytes, totalBytes, level, text: `${formatBytes(freeBytes)} free of ${formatBytes(totalBytes)}` };
}

/** Reads each file root's drive once (two roots on one drive count once). Never throws; null when nothing could be read. */
export async function readDiskSpace(roots: string[] = fileRoots()): Promise<DiskSpaceSummary | null> {
  const byDrive = new Map<string, string>();
  for (const r of roots) {
    const drive = path.parse(r).root || r;
    if (!byDrive.has(drive.toUpperCase())) byDrive.set(drive.toUpperCase(), drive);
  }
  const drives: DriveSpace[] = [];
  for (const drive of byDrive.values()) {
    try {
      const s = await statfs(drive);
      drives.push({ drive, freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) });
    } catch {
      // A missing or unreadable drive is left out; the summary says what could be read.
    }
  }
  return summarizeDiskSpace(drives, reserveFromEnv());
}
