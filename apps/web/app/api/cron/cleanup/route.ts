import { rejectUnlessCronAuthorized } from "@/lib/cron-auth";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { sweepRetention } from "@/lib/retention";
import { pruneHousekeeping, prunePrivateRateLimits, sweepOrphans } from "@/lib/cleanup";
import { logger } from "@/lib/logger";
import { moveLegacyBucket } from "@/lib/files/move-legacy";
import { fileStore } from "@/lib/files/store";
import { FILE_BUCKETS } from "@/lib/files/paths";

/** Old Supabase Storage files moved onto the print server per bucket per run (until Supabase is empty). */
const MOVE_LIMIT = 300;
/** The PC's cron caller waits 120 s (tools/self-host/run-cron.ps1): stop starting new moves after 60 s. */
const MOVE_BUDGET_MS = 60_000;

/** Same per-step cap the 15-minute sweep uses; a capped run just continues on the next daily run. */
const LIMIT = 500;

export const maxDuration = 60;

/**
 * Cleanup (Windows task on the print server, daily 03:00 - tools/self-host/setup-web.ps1; never Vercel, which cannot reach the files; it was weekly until 2026-10-26, when link-import and booklet files made a faster pace sensible):
 *  1. retention: purge stored PDFs of finished jobs past their org's window
 *     (default 7 days completed/failed, 3 rejected) - rows are kept. The daily
 *     /api/cron/sweep does this too; running it here is a harmless idempotent
 *     backstop (files_purged_at is null filter) in case that sweep is paused.
 *  2. orphaned storage objects (gateway-intake > 24h, job files with no row);
 *  3. moving old files from Supabase Storage onto the print server's disk (bounded; stops once Supabase is empty);
 *  4. bounded-table housekeeping (finished remote commands; the library's cache, daily text and finished fetch jobs; rate-limit windows older than a day).
 * Each step is independent: one failing does not stop the others.
 */
export async function GET(request: Request) {
  const rejected = rejectUnlessCronAuthorized(request);
  if (rejected) return rejected;

  const supabase = createServiceRoleClient();
  const now = new Date();
  const results = {
    filesDeleted: 0,
    jobsPurged: 0,
    intakeDeleted: 0,
    jobOrphansDeleted: 0,
    partsDeleted: 0,
    remoteCommandsDeleted: 0,
    libraryPagesDeleted: 0,
    libraryDailyTextsDeleted: 0,
    serverJobsDeleted: 0,
    rateLimitBucketsDeleted: 0,
    legacyMoved: 0,
    legacyDeleted: 0,
    legacyFailed: 0,
    truncated: false,
  };
  const errors: string[] = [];
  let orphanPaths: string[] = [];

  try {
    const r = await sweepRetention(supabase, { now, limit: LIMIT });
    results.filesDeleted = r.filesDeleted;
    results.jobsPurged = r.jobsPurged;
  } catch (err) {
    errors.push(`retention: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    const r = await sweepOrphans(supabase, { now, maxDeletes: LIMIT });
    results.intakeDeleted = r.intakeDeleted;
    results.jobOrphansDeleted = r.jobOrphansDeleted;
    results.partsDeleted = r.partsDeleted ?? 0;
    results.truncated = r.truncated;
    orphanPaths = r.orphanPaths;
  } catch (err) {
    errors.push(`orphans: ${err instanceof Error ? err.message : String(err)}`);
  }
  const moveStopAt = Date.now() + MOVE_BUDGET_MS;
  for (const bucket of FILE_BUCKETS) {
    try {
      const r = await moveLegacyBucket(supabase.storage.from(bucket), fileStore(), bucket, MOVE_LIMIT, moveStopAt);
      results.legacyMoved += r.moved;
      results.legacyDeleted += r.deleted;
      results.legacyFailed += r.failed.length;
      if (r.failed.length > 0) errors.push(`move ${bucket}: ${r.failed.length} file(s) not moved, e.g. ${r.failed[0]}`);
    } catch (err) {
      errors.push(`move ${bucket}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  try {
    const r = await pruneHousekeeping(supabase, { now, limit: LIMIT });
    results.remoteCommandsDeleted = r.remoteCommandsDeleted;
    results.libraryPagesDeleted = r.libraryPagesDeleted ?? 0;
    results.libraryDailyTextsDeleted = r.libraryDailyTextsDeleted ?? 0;
    results.serverJobsDeleted = r.serverJobsDeleted ?? 0;
  } catch (err) {
    errors.push(`housekeeping: ${err instanceof Error ? err.message : String(err)}`);
  }
  results.rateLimitBucketsDeleted = await prunePrivateRateLimits(supabase);

  logger.info("cleanup finished", { step: "cleanup", ...results, errors });
  return Response.json({ ok: errors.length === 0, ranAt: now.toISOString(), results, orphanPaths, errors });
}

export const POST = GET;
