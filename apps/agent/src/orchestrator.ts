/**
 * Main loop: poll claimable jobs -> claim -> download -> print -> monitor ->
 * report. Every stage is wrapped so ANY failure (printer offline, malformed
 * file, locked file, PowerShell failure, network drop, disk full, ...)
 * becomes a reported `failed` status, NEVER an uncaught exception that
 * crashes the process (docs/architecture.md sec 17).
 *
 * This module also owns the heartbeat and remote-command polling ticks,
 * since docs/agent-api.md describes all three (heartbeat, claimable jobs,
 * commands) as polled on the same short interval rather than three
 * independent connections.
 */

import { formatMayHavePrinted, formatPrinterErrorMarker, type JobState } from "@printio/shared";
import { createWriteStream, mkdirSync, readFileSync, rmSync, statSync, unlinkSync } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import { effectivePollSeconds, type AgentConfig } from "./config.js";
import type { CloudClient, ClaimableJob, RemoteCommandEnvelope } from "./cloud-client.js";
import type { JobQueue } from "./job-queue.js";
import { alreadySent, createSendLedger, type SendEntry } from "./send-ledger.js";
import type { PrinterManager } from "./printer-manager.js";
import type { SpoolerMonitor } from "./spooler-monitor.js";
import { findNewJobId } from "./spooler-monitor.js";
import type { HealthMonitor } from "./health-monitor.js";
import { buildPrintSettingsString, executePrint } from "./print-executor.js";
import { checkRawTarget as defaultCheckRawTarget, type RawTargetCheck } from "./raw-host-policy.js";
import { trackSending } from "./send-activity.js";
import { RAW_DEFERRED_STATUSES, RAW_SUCCESS_STATUSES, executeRawPrint, feedbackCapMs, type PrinterVerdict, type RawListen, type RawTimeouts } from "./raw-print-executor.js";
import { createPrinterHealthGate, type PrinterHealthGateOptions } from "./printer-health-gate.js";
import { PROFILE_COOLDOWN_MS, decideDownloadFailure, decideRawFailure, type WaitKind } from "./retry-policy.js";
import { handleCommand } from "./commands.js";
import { createSelfUpdateDeps, performSelfUpdate, performUpdateCheck } from "./self-update.js";
import {
  isSafeJobId,
  MAX_DOWNLOAD_BYTES,
  sanitizeLocalFileName,
  validateDownloadUrl,
  validateQueueName,
  type DownloadUrlPolicy,
} from "./input-validation.js";
import { CloudApiError, CloudNetworkError, DownloadValidationError, PrintExecutionError, SpoolerError, TransientDownloadError } from "./errors.js";
import type { Logger } from "./logger.js";

export interface OrchestratorDeps {
  config: AgentConfig;
  cloudClient: CloudClient;
  jobQueue: JobQueue;
  printerManager: PrinterManager;
  spoolerMonitor: SpoolerMonitor;
  healthMonitor: HealthMonitor;
  logger: Logger;
  /** Clock, injectable for tests (the per-printer cooldown). */
  now?: () => number;
  /** Raw sender, injectable for tests; defaults to the real TCP sender. */
  rawPrint?: typeof executeRawPrint;
  /** Windows-queue sender, injectable for tests; defaults to the real SumatraPDF call. */
  windowsPrint?: typeof executePrint;
  /** The short pause between pre-send attempts to reach the cloud, injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Raw connect/write timeouts, injectable for tests. */
  rawTimeouts?: RawTimeouts;
  /** Printer-feedback timings (poll interval, read time, overall cap), injectable for tests. */
  rawFeedbackTimings?: Pick<RawListen, "pollIntervalMs" | "readMs" | "capMs">;
  /** Safety net after an unconfirmed raw job (printer-health-gate.ts): the status read, the cap and the retry pause, injectable for tests. */
  printerGate?: Pick<PrinterHealthGateOptions, "probe" | "capMs" | "retryDelayMs">;
  /** Decides whether a raw target may be sent to (private-LAN only, optional allow-list); injectable for tests. */
  checkRawTarget?: (target: { host: string; port: number }) => Promise<RawTargetCheck>;
  /** Tests/dev only: allow http / loopback download URLs (production requires a public https host). */
  allowLocalDownloads?: boolean;
}

/** What one processJob() call tells its caller (the poll loop). */
export interface ProcessOutcome {
  /** The job could not be handed to the printer, so this printer profile gets a short cooldown. */
  printerNotAvailable?: boolean;
  /** The raw bytes reached the printer: the printer is there, so any cooldown is cleared. */
  sent?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** How long, in total, a job may wait on a cloud that does not answer before it is printed anyway (owner's decision). */
const PRE_SEND_WAIT_MS = 5_000;
const PRE_SEND_RETRY_GAP_MS = 1_000;
/** The web app's own words for "do not print this". Anything else (a proxy's page, a 5xx) is not an answer about the job. */
const REFUSAL_CODES = new Set(["unauthenticated", "no_lease", "not_found", "illegal_transition", "wrong_state", "NOT_REGISTERED"]);

function isRefusal(err: unknown): boolean {
  return err instanceof CloudApiError && err.status >= 400 && err.status < 500 && REFUSAL_CODES.has(err.code);
}

const UNKNOWN_OUTCOME_MESSAGE = formatMayHavePrinted(
  "The print server stopped while sending this job to the printer, so it may already have printed. Check the printer before you press Try again.",
);

/**
 * Outcome of one `runOnce()` cycle, in terms of the three cloud-touching
 * sub-polls it runs (heartbeat, commands, claimable jobs) - each of which is
 * already independently retried by cloud-client.ts's `sendWithRetry`, so by
 * the time any of them reports failure here, that per-request retry budget
 * is already exhausted.
 *
 * - "success": all three reached the cloud.
 * - "failure": all three failed to reach the cloud - this is the "the whole
 *   backend is unreachable" case (sustained outage, agent's own network
 *   down, DNS gone, etc), and is the ONLY outcome that escalates the outer
 *   poll interval (see computeNextPollDelayMs). A single endpoint being
 *   flaky while the other two succeed is deliberately NOT treated the same
 *   as a total outage - e.g. heartbeat and claimable-jobs succeeding while
 *   only the commands poll 5xx's once in a while is a partial, likely
 *   transient, condition that cloud-client.ts's own per-request retries
 *   already absorb most of; escalating the whole fleet's cadence over that
 *   would be overreacting to noise instead of a real outage.
 * - "partial": some succeeded and some failed - holds the current backoff
 *   state steady (neither escalates further nor resets to the base
 *   interval) until a cycle resolves fully one way or the other.
 */
export type CycleOutcome = "success" | "partial" | "failure";

/** Classifies a cycle from its three sub-poll results. Exported for unit testing in isolation from the real network/heartbeat/printer plumbing. */
export function classifyCycleOutcome(results: readonly boolean[]): CycleOutcome {
  if (results.every((ok) => ok)) return "success";
  if (results.every((ok) => !ok)) return "failure";
  return "partial";
}

/**
 * Updates the consecutive-full-cycle-failure counter given this cycle's
 * outcome. A "failure" cycle increments it (driving computeNextPollDelayMs's
 * doubling further); a "success" cycle resets it to 0 immediately (no
 * gradual ramp-down - the instant the cloud is reachable again, the agent
 * snaps straight back to its normal configured cadence); a "partial" cycle
 * leaves it untouched, holding whatever backoff level was already in effect.
 */
export function nextConsecutiveFailures(outcome: CycleOutcome, current: number): number {
  if (outcome === "failure") return current + 1;
  if (outcome === "success") return 0;
  return current;
}

/**
 * Pure computation of the outer poll loop's next sleep duration (ms) given
 * how many consecutive full-cycle failures have just occurred.
 *
 * - 0 failures -> exactly `baseIntervalSeconds` (today's unchanged happy-path
 *   cadence - this function must be a no-op for a healthy Agent).
 * - Each additional consecutive failure doubles the delay from there
 *   (1 -> x2, 2 -> x4, 3 -> x8, ...), capped at `maxIntervalSeconds` so a
 *   long outage never pushes an Agent out to some absurd multi-hour sleep it
 *   can't be nudged out of short of a restart.
 *
 * Exported standalone (no cloud-client/health-monitor/logger dependency) so
 * it can be unit tested the way job-queue.ts's `moreAdvancedState` and
 * commands.ts's allow-list are - see test/orchestrator.test.ts.
 */
export function computeNextPollDelayMs(
  consecutiveFailures: number,
  baseIntervalSeconds: number,
  maxIntervalSeconds: number,
): number {
  const baseMs = baseIntervalSeconds * 1000;
  if (consecutiveFailures <= 0) return baseMs;
  const maxMs = maxIntervalSeconds * 1000;
  const scaledMs = baseMs * 2 ** consecutiveFailures;
  return Math.min(scaledMs, maxMs);
}

/** After this many consecutive 401/403 answers the credentials are almost certainly revoked: stop hammering the cloud. */
export const AUTH_FAILURE_THRESHOLD = 5;
export const AUTH_FAILURE_BACKOFF_MS = 10 * 60_000;

/** Continuous 0-10% on top of a cycle sleep (never shortens it), so a fleet cannot stay phase-locked. */
export function applyCycleJitter(delayMs: number, random: () => number = Math.random): number {
  return delayMs * (1 + random() * 0.1);
}

/** The sleep before the next cycle: the computed delay, raised to the auth backoff once credentials keep being refused, plus jitter. */
export function nextSleepMs(delayMs: number, consecutiveAuthFailures: number, random: () => number = Math.random): number {
  const base = consecutiveAuthFailures >= AUTH_FAILURE_THRESHOLD ? Math.max(delayMs, AUTH_FAILURE_BACKOFF_MS) : delayMs;
  return applyCycleJitter(base, random);
}

async function downloadJobFile(
  downloadUrl: string,
  destPath: string,
  logger: Logger,
  policy: DownloadUrlPolicy = {},
): Promise<{ bytesWritten: number }> {
  const checked = validateDownloadUrl(downloadUrl, policy);
  if (!checked.ok) throw new DownloadValidationError(`refusing to download: ${checked.reason}`);
  let res: Response;
  try {
    // redirect: "error" - a redirect could point a vetted public URL at an internal address.
    res = await fetch(checked.url, { redirect: "error" });
  } catch (err) {
    // Says nothing about the job: the network or the storage service is down. The job waits instead of failing.
    throw new TransientDownloadError(`download request could not be made: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (res.status >= 500 || res.status === 429 || res.status === 408) {
    throw new TransientDownloadError(`download request failed with status ${res.status}`);
  }
  if (!res.ok || !res.body) {
    throw new DownloadValidationError(`download request failed with status ${res.status}`);
  }

  mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.partial`;
  const expectedLength = res.headers.get("content-length");
  if (expectedLength && Number(expectedLength) > MAX_DOWNLOAD_BYTES) {
    throw new DownloadValidationError(`document is larger than the ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB limit`);
  }

  // Stream to disk rather than buffering the whole file in memory - matters
  // for the "large job" case in the physical validation checklist (README).
  await new Promise<void>((resolve, reject) => {
    const fileStream = createWriteStream(tmpPath);
    const nodeStream = Readable.fromWeb(res.body as unknown as import("node:stream/web").ReadableStream);
    let received = 0;
    nodeStream.on("data", (c: Buffer) => {
      received += c.length;
      if (received > MAX_DOWNLOAD_BYTES) {
        nodeStream.destroy(new DownloadValidationError(`document is larger than the ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB limit`));
      }
    });
    nodeStream.pipe(fileStream);
    nodeStream.on("error", (e) => {
      fileStream.destroy();
      reject(e);
    });
    fileStream.on("error", reject);
    fileStream.on("finish", resolve);
  });

  const bytesWritten = statSync(tmpPath).size;
  if (bytesWritten === 0) {
    unlinkSync(tmpPath);
    throw new DownloadValidationError("downloaded file is empty (0 bytes)");
  }
  if (expectedLength && Number(expectedLength) !== bytesWritten) {
    logger.warn("downloaded file size does not match Content-Length - continuing, but flagging it", {
      expectedLength,
      bytesWritten,
    });
  }

  // Cheap-but-real validation: a genuine PDF starts with "%PDF-". Catches a
  // truncated/HTML-error-page download before it ever reaches SumatraPDF.
  const head = readFileSync(tmpPath, { encoding: "latin1", flag: "r" }).slice(0, 5);
  if (head !== "%PDF-") {
    unlinkSync(tmpPath);
    throw new DownloadValidationError('downloaded file does not start with the PDF magic bytes ("%PDF-")');
  }

  const { renameSync } = await import("node:fs");
  renameSync(tmpPath, destPath);
  return { bytesWritten };
}

export function createOrchestrator(deps: OrchestratorDeps) {
  const { config, cloudClient, jobQueue, printerManager, spoolerMonitor, healthMonitor, logger } = deps;
  const now = deps.now ?? Date.now;
  const pause = deps.sleep ?? sleep;
  const ledger = createSendLedger(config.localStoragePath, logger, now);
  const rawPrint = deps.rawPrint ?? executeRawPrint;
  const windowsPrint = deps.windowsPrint ?? executePrint;
  const checkRawTarget =
    deps.checkRawTarget ?? ((target: { host: string; port: number }) => defaultCheckRawTarget(target, { allowedHosts: config.rawAllowedHosts }));
  let stopped = false;
  let restartRequested = false;
  /** printerProfileId -> epoch ms until which its queued jobs are left alone (see PROFILE_COOLDOWN_MS). */
  const profileCooldownUntil = new Map<string, number>();
  /** jobId -> printerProfileId of raw jobs that are being confirmed by polling the printer. Their final report waits for the verdict. The same printer's next job does NOT wait: it is sent at once and confirmed after this one (see PrinterWatch). */
  const listening = new Map<string, string>();
  /** Raw printers whose last job was not confirmed are checked once before the next raw job is sent to them. */
  const printerGate = createPrinterHealthGate({ logger, now, ...deps.printerGate });

  async function safeReportStatus(jobId: string, status: Parameters<CloudClient["reportStatus"]>[1], message?: string, metadata?: Record<string, unknown>) {
    try {
      await cloudClient.reportStatus(jobId, status, message, metadata);
    } catch (err) {
      // We tried our best to tell the cloud; if even that fails (network
      // down), the lease will simply expire server-side and the job
      // returns to the pool (docs/architecture.md sec 13/17) - this must
      // never throw back into the caller.
      logger.error("failed to report job status to cloud - lease will expire naturally if this persists", {
        jobId,
        status,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Hands a still-`claimed` job back to the queue ("waiting for the printer") instead of failing it. The web app
   * applies the backoff and, once the job has been unprintable for the whole window, fails it itself. Never
   * throws. 409 (no longer ours / already released) means there is nothing left to do; 404 is an older web app
   * without the endpoint, so the job is reported failed exactly as it always was.
   */
  async function releaseJobToQueue(jobId: string, kind: WaitKind, reason: string, jobLogger: Logger): Promise<void> {
    try {
      const r = await cloudClient.releaseJob(jobId, kind, reason);
      jobQueue.removeJob(jobId);
      if (r.outcome === "waiting") {
        jobLogger.warn("printer not available - job released back to the queue to wait", { kind, tries: r.tries, retryAt: r.retryAt, reason });
      } else {
        jobLogger.error("job has been waiting for the printer too long - the web app marked it failed (owner can Try again)", { kind, reason });
      }
    } catch (err) {
      if (err instanceof CloudApiError && err.status === 409) {
        jobQueue.removeJob(jobId);
        jobLogger.info("job could not be released because it is no longer ours - nothing more to do", { code: err.code });
        return;
      }
      if (err instanceof CloudApiError && err.status === 404) {
        jobLogger.warn("web app has no release endpoint (older version) - reporting the job failed as before", { reason });
        jobQueue.upsertJob(jobId, { state: "failed", lastError: reason });
        await safeReportStatus(jobId, "failed", reason);
        return;
      }
      // Cannot tell the web app: the lease will simply expire and the sweep returns the job to the queue.
      jobQueue.removeJob(jobId);
      jobLogger.error("could not release the job back to the queue - its lease will expire naturally", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Reports the remaining statuses of a job whose document has already been sent, in order, persisting progress after
   * each one. Stops quietly on a network/server problem (the next poll tries again); drops the record when the web app
   * says the job is no longer ours (409/403/404: e.g. the sweep re-queued it), so it is never retried for ever.
   */
  async function driveSentReports(jobId: string, jobLogger: Logger, opts: { holdLast?: boolean } = {}): Promise<void> {
    for (;;) {
      const rec = jobQueue.getJob(jobId);
      const next = rec?.sentUnreported?.[0];
      if (!rec || !next) return;
      // Printer feedback: the last report (completed, or failed when the printer needs attention) waits for the printer's verdict.
      if (opts.holdLast && (rec.sentUnreported?.length ?? 0) <= 1) return;
      const sentChain = next === "submitted_to_spooler" || next === "completed";
      const sentNote = rec.sentVia === "windows-queue" ? undefined : "sent to printer raw port";
      try {
        await cloudClient.reportStatus(
          jobId,
          next as Parameters<CloudClient["reportStatus"]>[1],
          next === "completed" && rec.reportNote ? rec.reportNote : sentChain ? sentNote : next === "failed" ? rec.lastError : undefined,
          sentChain ? { bytesSent: rec.bytesSent } : undefined,
        );
      } catch (err) {
        if (err instanceof CloudApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          jobLogger.warn("web app no longer accepts reports for a job that was already sent - dropping the local record", { status: err.status, code: err.code, next });
          jobQueue.removeJob(jobId);
        } else {
          jobLogger.warn("could not report a job that was already sent - will try again on the next poll", {
            next,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }
      const rest = (rec.sentUnreported ?? []).slice(1);
      if (rest.length === 0) {
        if (next === "failed") jobQueue.removeJob(jobId); // the printer's attention message is reported: nothing more to track, and the job is never sent again
        else jobQueue.upsertJob(jobId, { state: "completed", sentUnreported: [] }); // completed prunes the record
        return;
      }
      jobQueue.upsertJob(jobId, { sentUnreported: rest });
    }
  }

  async function redriveUnreported(): Promise<void> {
    for (const record of jobQueue.listActiveJobs()) {
      if (listening.has(record.jobId)) continue; // still waiting for the printer's verdict
      if (record.sentUnreported && record.sentUnreported.length > 0) {
        await driveSentReports(record.jobId, logger.child({ jobId: record.jobId }));
      }
    }
  }

  /**
   * Printer feedback: the printer's verdict decides the LAST report of a job that was already sent. Confirmed or
   * unconfirmed (silence, a close, a reset) both end as `completed` - only the words differ; the printer needing
   * attention when we stopped waiting ends as `failed` with the printer's own words (the web app never re-queues
   * that). Nothing here ever sends the document again. Runs in the background so the poll loop is not held.
   */
  async function finishAfterPrinterVerdict(jobId: string, verdict: Promise<PrinterVerdict>, jobLogger: Logger, printerKey: string): Promise<void> {
    let v: PrinterVerdict | undefined;
    try {
      v = await verdict;
    } catch {
      /* the verdict never rejects; unconfirmed it is */
    }
    listening.delete(jobId);
    // Not confirmed (silence, attention, a short count) = suspect: the next raw job to this printer is only sent after one healthy status read.
    if (v?.outcome === "confirmed") printerGate.markHealthy(printerKey);
    else printerGate.markSuspect(printerKey);
    try {
      // Into the ledger first: the local record may be gone (reports refused) while the job can still be claimed again.
      if (v?.outcome === "attention") ledger.markSent(jobId, formatPrinterErrorMarker({ ...(v.code !== undefined ? { code: v.code } : {}), text: v.text }));
      const rec = jobQueue.getJob(jobId);
      if (!rec?.sentUnreported?.length) return; // dropped meanwhile (the web app no longer accepts reports)
      if (v?.outcome === "attention") {
        const message = formatPrinterErrorMarker({ ...(v.code !== undefined ? { code: v.code } : {}), text: v.text });
        jobLogger.warn("the printer needs attention and did not finish this job in time", { code: v.code, text: v.text, pages: v.pages, expected: v.expected });
        jobQueue.upsertJob(jobId, { sentUnreported: [...rec.sentUnreported.filter((x) => x !== "completed"), "failed"], lastError: message });
      } else if (v?.outcome === "confirmed") {
        const n = Math.min(v.pages, v.expected);
        jobLogger.info("printer confirmed every page", { pages: v.pages, expected: v.expected });
        jobQueue.upsertJob(jobId, { reportNote: `Printer confirmed ${n} of ${v.expected} page${v.expected === 1 ? "" : "s"}` });
      } else {
        jobLogger.info("printer did not confirm every page - counted as sent, as before", { reason: v?.reason, pages: v?.pages, expected: v?.expected });
        jobQueue.upsertJob(jobId, { reportNote: "Sent to the printer; it did not confirm each page" });
      }
      await driveSentReports(jobId, jobLogger);
    } catch (err) {
      jobLogger.error("could not report the printer's verdict - the remaining reports are re-driven on the next poll", { error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** The job was sent (or may have been): bring the web app up to date through the normal reports, without sending. */
  async function settleAlreadySent(jobId: string, entry: SendEntry, jobLogger: Logger): Promise<void> {
    jobLogger.warn("this job was already sent to the printer - not sending it again", { sendState: entry.state });
    let failed: string | undefined;
    if (entry.state === "sending") failed = UNKNOWN_OUTCOME_MESSAGE;
    else if (entry.failed) {
      failed = entry.failed.startsWith("[printio:")
        ? entry.failed
        : formatMayHavePrinted(`This job was already sent to the printer, so it was not sent again. Check the printer before you press Try again. (${entry.failed})`);
    }
    jobQueue.upsertJob(jobId, {
      sentUnreported: failed ? ["failed"] : [...RAW_DEFERRED_STATUSES],
      sentVia: undefined,
      lastError: failed,
      reportNote: failed ? undefined : "Already sent to the printer earlier; not sent again",
    });
    await driveSentReports(jobId, jobLogger);
  }

  async function processJob(claimable: ClaimableJob): Promise<ProcessOutcome> {
    const procOutcome: ProcessOutcome = {};
    const jobLogger = logger.child({ jobId: claimable.jobId, printerProfileId: claimable.printerProfileId });

    // --- Claim ---
    let leaseExpiresAt: string;
    let personRetry: string | null | undefined;
    try {
      const claimResult = await cloudClient.claimJob(claimable.jobId);
      if (!claimResult.ok) {
        jobLogger.info("job already claimed elsewhere - skipping", { reason: claimResult.reason });
        return procOutcome;
      }
      leaseExpiresAt = claimResult.leaseExpiresAt;
      personRetry = claimResult.personRetry;
    } catch (err) {
      jobLogger.warn("claim failed (network/API) - will retry on a future poll", {
        error: err instanceof Error ? err.message : String(err),
      });
      return procOutcome;
    }

    const existing = jobQueue.getJob(claimable.jobId);
    jobQueue.upsertJob(claimable.jobId, {
      printerProfileId: claimable.printerProfileId,
      jobNumber: claimable.jobNumber,
      state: "claimed",
      leaseExpiresAt,
      attemptCount: (existing?.attemptCount ?? 0) + 1,
      personRetry: personRetry ?? null,
      // Left over from an earlier attempt: this claim starts clean.
      sentUnreported: undefined,
      spoolerJobId: undefined,
      reportNote: undefined,
    });

    // The one check before any send, on both paths: was this job already sent from this machine?
    try {
      const prior = ledger.get(claimable.jobId);
      if (alreadySent(prior, personRetry)) {
        await settleAlreadySent(claimable.jobId, prior, jobLogger);
        return procOutcome;
      }
    } catch (err) {
      // Cannot tell: do not print. The job stays claimed and its lease returns it to the queue.
      jobLogger.error("could not read the already-sent list - not printing this job now", { error: err instanceof Error ? err.message : String(err) });
      jobQueue.removeJob(claimable.jobId);
      return procOutcome;
    }

    // The downloaded PDF is only needed until the job leaves this machine (SumatraPDF has read it / the raw
    // socket has flushed it); a retry downloads a fresh copy, so it is always removed when this job is done.
    let downloadedPath: string | undefined;
    // True while the web app still has this job as `claimed`: the only state it can be released from. We ask for
    // that (keepClaimed); an older web app ignores the request and has already moved the job to `downloading`.
    let holdsClaim = false;
    /** This attempt has written "about to send" to the ledger. */
    let began = false;

    // Reports made BEFORE the send double as the last check that the job is still wanted: a status change in the web
    // app is atomic, so a job cancelled first refuses the report and one reported `printing` can no longer be cancelled.
    let waitLeftMs = PRE_SEND_WAIT_MS;
    /** Reports the web app has not acknowledged, oldest first. */
    const unsent: Array<{ status: JobState; message?: string; metadata?: Record<string, unknown> }> = [];
    /** "no" = the web app says do not print; "ok" = it answered; "unanswered" = print anyway. */
    const ask = async (call: (opts: { retry: boolean; timeoutMs: number }) => Promise<void>): Promise<"ok" | "no" | "unanswered"> => {
      for (;;) {
        const started = now();
        try {
          await call({ retry: false, timeoutMs: Math.max(1_000, waitLeftMs) });
          return "ok";
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          if (isRefusal(err)) {
            jobLogger.warn("the web app says not to print this job (cancelled, or no longer ours) - not printing it", { error });
            jobQueue.removeJob(claimable.jobId);
            return "no";
          }
          waitLeftMs -= now() - started;
          const finalAnswer = err instanceof CloudApiError && err.status < 500 && err.status !== 408 && err.status !== 429;
          if (finalAnswer || waitLeftMs <= PRE_SEND_RETRY_GAP_MS) {
            jobLogger.warn("could not check the job with the web app - carrying on", { error });
            return "unanswered";
          }
          await pause(PRE_SEND_RETRY_GAP_MS);
          waitLeftMs -= PRE_SEND_RETRY_GAP_MS;
        }
      }
    };
    /** Sends this and any earlier unacknowledged report, in order. False = do not print. */
    const reportBeforeSend = async (status: JobState, metadata?: Record<string, unknown>): Promise<boolean> => {
      unsent.push({ status, metadata });
      for (let next = unsent[0]; next; next = unsent[0]) {
        const { status: s, metadata: m } = next;
        const answer = await ask((opts) => cloudClient.reportStatus(claimable.jobId, s, undefined, m, opts));
        if (answer !== "ok") return answer === "unanswered";
        unsent.shift();
      }
      return true;
    };
    try {
      // --- Download ---
      const dlStarted = now();
      let dl: Awaited<ReturnType<typeof cloudClient.getDownloadUrl>>;
      try {
        dl = await cloudClient.getDownloadUrl(claimable.jobId, { keepClaimed: true });
      } catch (err) {
        // The website or its database is down: that says nothing about the job, so it waits instead of failing.
        if (err instanceof CloudNetworkError || (err instanceof CloudApiError && err.status >= 500)) {
          holdsClaim = true;
          throw new TransientDownloadError(err.message);
        }
        throw err;
      }
      // How long the website took to hand over the link (incl. retries): stored with the "downloading" event, so slow jobs
      // can be explained from the database (2026-12-08: 13% of jobs lost 15+ s here, cause not yet known).
      const downloadUrlMs = Math.max(0, Math.round(now() - dlStarted));
      holdsClaim = dl.jobStatus === "claimed";
      if (!dl.printRequest.raw) {
        jobQueue.rememberQueueForProfile(dl.printRequest.printerProfileId, dl.printRequest.windowsQueueName);
      }
      // A raw job stays `claimed` (locally and in the cloud) until its bytes have really been sent; everything
      // else moves on as it always did.
      const deferRawReports = holdsClaim && !!dl.printRequest.raw;
      if (!deferRawReports) {
        jobQueue.upsertJob(claimable.jobId, { state: "downloading", windowsQueueName: dl.printRequest.windowsQueueName });
        if (holdsClaim && !(await reportBeforeSend("downloading", { downloadUrlMs }))) return procOutcome;
      } else {
        jobQueue.upsertJob(claimable.jobId, { windowsQueueName: dl.printRequest.windowsQueueName });
      }

      if (!isSafeJobId(claimable.jobId)) throw new DownloadValidationError("refusing a job with an unsafe id");
      if (!dl.printRequest.raw && !validateQueueName(dl.printRequest.windowsQueueName)) {
        throw new DownloadValidationError("refusing a job whose printer queue name is not valid");
      }
      const localFileName = `${claimable.jobId}-${sanitizeLocalFileName(dl.fileName)}`;
      const localFilePath = path.join(config.localStoragePath, "downloads", localFileName);
      downloadedPath = localFilePath;
      await downloadJobFile(dl.downloadUrl, localFilePath, jobLogger, {
        allowedHosts: config.downloadAllowedHosts,
        allowLocal: deps.allowLocalDownloads,
      });
      if (!deferRawReports) {
        jobQueue.upsertJob(claimable.jobId, { state: "downloaded", localFilePath });
        if (!(await reportBeforeSend("downloaded"))) return procOutcome;

        // --- Print ---
        jobQueue.upsertJob(claimable.jobId, { state: "printing" });
        if (!(await reportBeforeSend("printing"))) return procOutcome;
      } else {
        jobQueue.upsertJob(claimable.jobId, { localFilePath });
      }

      if (dl.printRequest.raw) {
        // Raw-port path: no SumatraPDF, no spooler, nothing to identify or
        // monitor. Flushed + closed socket == completed.
        //
        // A printer that is off, offline, busy or jammed is NOT a failed job (the raw port buffers data and
        // prints when ready), so while the job is still `claimed` a send that cannot complete is released back
        // to the queue to wait (retry-policy.ts has the decision table). Only a job that can never print fails.
        //
        // The host:port came from the cloud; only private-LAN printers are ever written to (raw-host-policy.ts,
        // security review F8). A refusal is permanent for this job - it fails with the reason - and the address
        // that was checked is the one connected to, so a DNS answer cannot change in between.
        const target = await checkRawTarget({ host: dl.printRequest.raw.host, port: dl.printRequest.raw.port });
        if (!target.ok) {
          jobLogger.error("raw print refused: target not allowed", { host: dl.printRequest.raw.host, port: dl.printRequest.raw.port, reason: target.reason });
          jobQueue.upsertJob(claimable.jobId, { state: "failed", lastError: target.reason });
          await safeReportStatus(claimable.jobId, "failed", `raw print: ${target.reason}`);
          return procOutcome;
        }
        const rawTarget = dl.printRequest.raw;
        // Safety net (printer-health-gate.ts): after an unconfirmed job, one status read before sending anything more. Only a
        // job that can still be released can wait; an older web app that already moved it on keeps today's behaviour.
        const printerKey = `${target.host}:${target.port}`;
        if (holdsClaim) {
          const gate = await printerGate.check(printerKey, { host: target.host, port: target.port });
          if (!gate.allow) {
            jobLogger.warn("raw job not sent: the printer does not read ready after an unconfirmed job", { printer: printerKey, reason: gate.reason });
            procOutcome.printerNotAvailable = true;
            await releaseJobToQueue(claimable.jobId, "unavailable", gate.reason, jobLogger);
            return procOutcome;
          }
        }
        // Printer feedback needs a known page count (older servers do not send one: then nothing changes).
        const expectedPages = dl.printRequest.expectedPages;
        // The listen is held to the job's real lease (leaseExpiresAt from the claim): past it the stale-lease sweep would fail a job that may still print.
        const leaseCapMs = config.printerFeedback && Number.isInteger(expectedPages) && (expectedPages as number) > 0 ? feedbackCapMs(expectedPages as number, leaseExpiresAt, now()) : null;
        const feedback: RawListen | undefined =
          leaseCapMs !== null
            ? {
                expectedPages: expectedPages as number,
                jobToken: claimable.jobId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8),
                capMs: leaseCapMs,
                countBaseline: true, // read the printer's page counter before the job; the rise afterwards is the dependable confirmation
                ...deps.rawFeedbackTimings,
                onUpdate: (u) => {
                  if (u.attention) jobLogger.warn("printer says it needs attention", { code: u.attention.code, text: u.attention.text, pages: u.pages, expected: u.expected });
                  else jobLogger.info("printer progress", { pages: u.pages, expected: u.expected });
                },
              }
            : undefined;
        const pdf = readFileSync(localFilePath);
        // A job still `claimed` has made no report yet, so ask now (atomic against cancel, like the reports above).
        if (holdsClaim && (await ask((opts) => cloudClient.confirmSend(claimable.jobId, opts))) === "no") return procOutcome;
        ledger.begin(claimable.jobId, personRetry ?? null);
        began = true;
        const result = await trackSending(() =>
          rawPrint({
            raw: { ...rawTarget, host: target.host, port: target.port },
            request: dl.printRequest,
            pdf,
            timeouts: deps.rawTimeouts,
            ...(feedback ? { feedback } : {}),
          }),
        );
        if (!result.ok) {
          const decision = holdsClaim ? decideRawFailure(result.failure) : ({ action: "fail" } as const);
          // Every byte left this machine and only the printer's close is missing: it may have the whole job.
          if (decision.action === "fail" && result.failure.kind === "write_timeout" && result.failure.flushed) ledger.markSent(claimable.jobId, result.reason);
          else ledger.clear(claimable.jobId);
          if (decision.action === "release") {
            jobLogger.warn("raw print could not reach the printer", { reason: result.reason, failure: result.failure });
            procOutcome.printerNotAvailable = true;
            await releaseJobToQueue(claimable.jobId, decision.kind, result.reason, jobLogger);
            return procOutcome;
          }
          jobLogger.error("raw print failed", { reason: result.reason });
          jobQueue.upsertJob(claimable.jobId, { state: "failed", lastError: result.reason });
          await safeReportStatus(claimable.jobId, "failed", `raw print: ${result.reason}`);
          return procOutcome;
        }
        ledger.markSent(claimable.jobId);
        procOutcome.sent = true;
        // The bytes are at the printer. Record that BEFORE the first report, so that if the web app cannot be
        // reached (or this process dies) the job is never released or sent again - only the reports are re-driven
        // (driveSentReports). Kept-claimed jobs report the whole chain now; legacy jobs already reported
        // downloaded + printing before the send.
        jobQueue.upsertJob(claimable.jobId, {
          sentUnreported: [...(holdsClaim ? RAW_DEFERRED_STATUSES : RAW_SUCCESS_STATUSES)],
          bytesSent: result.bytesSent,
        });
        if (result.printerOutcome) {
          // Report everything except the last status now, then wait (in the background) for the printer to say how it went.
          listening.set(claimable.jobId, claimable.printerProfileId);
          await driveSentReports(claimable.jobId, jobLogger, { holdLast: true });
          void finishAfterPrinterVerdict(claimable.jobId, result.printerOutcome, jobLogger, printerKey);
        } else {
          await driveSentReports(claimable.jobId, jobLogger);
        }
        jobLogger.info("job sent to the printer (raw port)", { bytesSent: result.bytesSent });
        return procOutcome;
      }

      const settingsString = buildPrintSettingsString({
        colorMode: dl.printRequest.colorMode,
        duplex: dl.printRequest.duplex,
        paperSize: dl.printRequest.paperSize,
        copies: dl.printRequest.copies,
        // The cloud overrides this only for a booklet job (forced
        // "noscale" - Printio has already imposed and independently scaled
        // every page, see apps/web/lib/pdf/imposition.ts and
        // ResolvedPrintRequest.fitMode's doc comment); every other job
        // falls back to this Agent's own configured default, unchanged from
        // before this field existed.
        fitMode: dl.printRequest.fitMode ?? config.printFitMode,
        collateMultiCopy: config.collateMultiCopy,
      });

      const before = await spoolerMonitor.listQueueJobs(dl.printRequest.windowsQueueName).catch((err) => {
        jobLogger.warn("could not snapshot queue before printing - job-id identification may be less reliable", {
          error: err instanceof Error ? err.message : String(err),
        });
        return [];
      });

      ledger.begin(claimable.jobId, personRetry ?? null);
      began = true;
      let invocation: Awaited<ReturnType<typeof windowsPrint>>;
      try {
        invocation = await windowsPrint(
          {
            sumatraPath: config.sumatraPath,
            windowsQueueName: dl.printRequest.windowsQueueName,
            pdfPath: localFilePath,
            settingsString,
          },
          jobLogger,
        );
      } catch (err) {
        // SumatraPDF that never ran sent nothing; one killed part-way may have.
        if (err instanceof PrintExecutionError && !err.details?.maybeSent) ledger.clear(claimable.jobId);
        else ledger.markSent(claimable.jobId, err instanceof Error ? err.message : String(err));
        began = false;
        throw err;
      }

      if (invocation.exitCode !== 0) {
        ledger.clear(claimable.jobId); // refused by SumatraPDF: nothing was printed, a retry may send it
        began = false;
        throw new PrintExecutionError(`SumatraPDF exited with code ${invocation.exitCode}`, {
          stdout: invocation.stdout.slice(0, 2000),
          stderr: invocation.stderr.slice(0, 2000),
        });
      }

      ledger.markSent(claimable.jobId);
      /** After the send a report that cannot be delivered is kept and re-driven, like on the raw path. */
      const reportAfterSend = async (status: JobState, message?: string, metadata?: Record<string, unknown>) => {
        if (unsent.length === 0) {
          try {
            await cloudClient.reportStatus(claimable.jobId, status, message, metadata);
            return;
          } catch (err) {
            jobLogger.error("failed to report job status to cloud", { status, error: err instanceof Error ? err.message : String(err) });
            if (isRefusal(err)) return;
          }
        }
        unsent.push({ status, message, metadata });
      };
      /** Records how the job ended, keeping whatever the web app has not heard yet. */
      const finish = async (status: "completed" | "failed", message: string, lastError?: string, metadata?: Record<string, unknown>) => {
        if (status === "failed") ledger.markSent(claimable.jobId, message);
        await reportAfterSend(status, message, metadata);
        if (unsent.length === 0) {
          jobQueue.upsertJob(claimable.jobId, { state: status, lastError });
          return;
        }
        jobQueue.upsertJob(claimable.jobId, {
          state: "submitted_to_spooler",
          sentUnreported: unsent.map((r) => r.status),
          sentVia: "windows-queue",
          ...(status === "completed" ? { reportNote: message } : { lastError: message }),
        });
      };
      jobQueue.upsertJob(claimable.jobId, { state: "submitted_to_spooler" });
      await reportAfterSend("submitted_to_spooler");

      // --- Identify our spooler job id (see spooler-monitor.ts findNewJobId) ---
      let spoolerJobId: number | undefined;
      for (let attempt = 0; attempt < 5 && spoolerJobId === undefined; attempt += 1) {
        const after = await spoolerMonitor.listQueueJobs(dl.printRequest.windowsQueueName).catch(() => []);
        const identified = findNewJobId(before, after, path.basename(localFilePath));
        if (identified) {
          spoolerJobId = identified.jobId;
          jobLogger.info("identified spooler job id", { spoolerJobId, confidence: identified.confidence });
        } else {
          await sleep(300);
        }
      }

      if (spoolerJobId === undefined) {
        // Honest, conservative outcome: SumatraPDF exited 0 (spooler
        // accepted it per docs/architecture.md sec 10), but we could not
        // identify which spooler job is ours, so we cannot safely monitor
        // or cancel it later - and per docs/known-limitations.md we do not
        // fabricate a `completed` we can't back up.
        jobLogger.warn(
          "SumatraPDF exited 0 but the agent could not identify the resulting spooler job id - " +
            "reporting failed rather than guessing at completion",
        );
        await finish(
          "failed",
          "print was submitted to SumatraPDF (exit 0) but the agent could not identify the resulting Windows spooler job for monitoring",
          "could_not_identify_spooler_job",
        );
        return procOutcome;
      }

      jobQueue.upsertJob(claimable.jobId, { spoolerJobId });

      // --- Monitor ---
      const outcome = await spoolerMonitor.pollUntilTerminal(dl.printRequest.windowsQueueName, spoolerJobId, {
        pollIntervalMs: config.spoolerPollIntervalMs,
        timeoutSeconds: config.spoolerTimeoutSeconds,
      });

      await finish(outcome.outcome, outcome.reason, outcome.outcome === "failed" ? outcome.reason : undefined, { rawSpoolerStatus: outcome.rawStatus });
      jobLogger.info(`job ${outcome.outcome}`, { reason: outcome.reason });
    } catch (err) {
      // Cancelled or taken away before we could even fetch it: nothing to report, just clean up.
      if (!began && isRefusal(err)) {
        jobLogger.warn("the web app says this job is no longer ours - not printing it", { error: (err as Error).message });
        jobQueue.removeJob(claimable.jobId);
        return procOutcome;
      }
      // A document that could not be fetched because the network/storage is down says nothing about the job:
      // while it is still `claimed` it waits instead of failing.
      if (err instanceof TransientDownloadError && holdsClaim) {
        const decision = decideDownloadFailure({ kind: "transient" });
        if (decision.action === "release") {
          jobLogger.warn("could not fetch the document - releasing the job to wait", { error: err.message });
          await releaseJobToQueue(claimable.jobId, decision.kind, err.message, jobLogger);
          return procOutcome;
        }
      }
      // Catch-all: ANY failure anywhere in claim->download->print->monitor
      // becomes a reported `failed` status, never an uncaught exception
      // (docs/architecture.md sec 17).
      let message = err instanceof Error ? err.message : String(err);
      if (began) {
        // Something broke during or after the send: never let an automatic retry send it again.
        if (ledger.get(claimable.jobId)?.state === "sending") message = UNKNOWN_OUTCOME_MESSAGE;
        else ledger.markSent(claimable.jobId, message);
      }
      const details =
        err instanceof PrintExecutionError || err instanceof SpoolerError ? err.details : undefined;
      jobLogger.error("job failed", { error: message, details });
      jobQueue.upsertJob(claimable.jobId, { state: "failed", lastError: message });
      await safeReportStatus(claimable.jobId, "failed", message, details);
    } finally {
      if (downloadedPath) {
        for (const p of [downloadedPath, `${downloadedPath}.partial`]) {
          try {
            rmSync(p, { force: true });
          } catch (err) {
            jobLogger.warn("could not delete the downloaded job file", { error: err instanceof Error ? err.message : String(err) });
          }
        }
      }
    }
    return procOutcome;
  }

  async function recoverInFlightJobs(): Promise<void> {
    for (const record of jobQueue.listActiveJobs()) {
      const jobLogger = logger.child({ jobId: record.jobId });
      // Sent to the printer before we died: only the reports are missing. Never release or fail it (a re-send prints twice).
      if (listening.has(record.jobId)) continue;
      if (record.sentUnreported && record.sentUnreported.length > 0) {
        // Also covers records written by an Agent from before the ledger existed.
        if (!ledger.get(record.jobId) && record.sentUnreported[0] !== "failed") ledger.markSent(record.jobId);
        jobLogger.info("a job that was already sent to the printer is missing its status reports - sending them now");
        await driveSentReports(record.jobId, jobLogger);
        continue;
      }
      // Died around the send. Only the ledger of THIS attempt counts: an older entry means a person's retry never got sent.
      const entry = ledger.get(record.jobId);
      const thisAttempt = entry && entry.personRetry === (record.personRetry ?? null);
      if (thisAttempt && (entry.state === "sending" || record.state === "claimed")) {
        await settleAlreadySent(record.jobId, entry, jobLogger);
        continue;
      }
      if (record.state === "printing" || record.state === "submitted_to_spooler") {
        if (record.windowsQueueName && record.spoolerJobId !== undefined) {
          jobLogger.info("resuming spooler monitoring for an in-flight job found on restart", {
            windowsQueueName: record.windowsQueueName,
            spoolerJobId: record.spoolerJobId,
          });
          try {
            const outcome = await spoolerMonitor.pollUntilTerminal(record.windowsQueueName, record.spoolerJobId, {
              pollIntervalMs: config.spoolerPollIntervalMs,
              timeoutSeconds: config.spoolerTimeoutSeconds,
            });
            jobQueue.upsertJob(record.jobId, { state: outcome.outcome });
            await safeReportStatus(record.jobId, outcome.outcome, `resumed after agent restart: ${outcome.reason}`);
            continue;
          } catch (err) {
            jobLogger.warn("failed to resume spooler monitoring after restart - reporting failed", {
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
        jobQueue.upsertJob(record.jobId, { state: "failed", lastError: "agent restarted mid-print" });
        await safeReportStatus(record.jobId, "failed", "agent restarted while this job was printing and it could not be resumed");
        continue;
      }

      // Still `claimed` (a raw job being sent when we died): nothing is known to have reached the printer, and
      // `claimed` is the one state a job can be released from, so it goes back to the queue to wait rather than
      // failing. (If the crash came mid-send the printer may have part of it; the owner decided waiting wins.)
      if (record.state === "claimed") {
        jobLogger.info("releasing a claimed job found on restart back to the queue", { state: record.state });
        await releaseJobToQueue(record.jobId, "unknown", "agent restarted before the job was sent", jobLogger);
        continue;
      }

      // Any later pre-print state (downloading/downloaded): we can't safely
      // assume the local file/lease is still good. Report failed and let
      // the cloud's retry/lease-expiry mechanism (docs/architecture.md sec
      // 13/17) pick it back up rather than risk a double-submission.
      jobLogger.info("dropping a pre-print in-flight job found on restart - letting the cloud's lease/retry logic recover it", {
        state: record.state,
      });
      await safeReportStatus(record.jobId, "failed", `agent restarted before printing (was in state "${record.state}")`);
      jobQueue.removeJob(record.jobId);
    }
  }

  /**
   * Returns `true` iff the claimable-jobs fetch itself reached the cloud
   * (regardless of what, if anything, happened to individual jobs
   * afterwards - a claim conflict or a single job's failure is not a cloud
   * connectivity problem, and per-job failures are already fully reported
   * via processJob's own catch-all). Returns `false` only when
   * `getClaimableJobs()` itself failed after cloud-client.ts's own retries.
   */
  async function pollClaimableJobs(): Promise<boolean> {
    return (await pollJobs(false)).ok;
  }

  /**
   * One claimable-jobs poll. With `embedCommands` the same call also brings the pending remote commands: they are
   * handled BEFORE any job is worked on (as the separate commands call always was), and when the website did not
   * include them (an older website) the separate commands call is made as before. `commandsOk` is only set then.
   */
  async function pollJobs(embedCommands: boolean): Promise<{ ok: boolean; commandsOk?: boolean }> {
    // First, finish reporting any job that was already sent to the printer (before anything new is claimed).
    await redriveUnreported();
    // Defense in depth on top of the cloud's own refusal (see
    // HeartbeatResponse.paused / docs/agent-api.md): while an admin has this
    // Agent paused, don't even ask for work. Returns `true` because nothing
    // failed - the cloud was reached this cycle by the heartbeat that told us
    // we're paused, and treating a deliberate pause as a connectivity failure
    // would wrongly escalate the outer poll backoff (see CycleOutcome).
    if (healthMonitor.isPaused()) {
      logger.debug("agent is paused by an administrator - not polling for claimable jobs this cycle");
      return { ok: true };
    }

    let jobs: ClaimableJob[];
    let embedded: RemoteCommandEnvelope[] | undefined;
    try {
      if (embedCommands) {
        const res = await cloudClient.getClaimableAndCommands();
        jobs = res.jobs;
        embedded = res.commands;
      } else {
        jobs = await cloudClient.getClaimableJobs();
      }
    } catch (err) {
      logger.warn("could not fetch claimable jobs this cycle", {
        error: err instanceof Error ? err.message : String(err),
      });
      return { ok: false, ...(embedCommands ? { commandsOk: false } : {}) };
    }
    let commandsOk: boolean | undefined;
    if (embedCommands) {
      if (embedded) {
        await runCommands(embedded);
        commandsOk = true;
      } else {
        // An older website (or a failed commands lookup there): ask for them separately, as before.
        commandsOk = await pollCommands();
      }
    }
    // The cloud lists jobs oldest first and we keep that order, one at a time. A job whose printer is still confirming an
    // earlier job is sent right away: the printer prints them in order, and one watcher per printer confirms each in turn
    // (PrinterWatch in raw-print-executor.ts), so nobody waits for the previous job's last page before theirs is sent.
    for (const job of jobs) {
      const until = profileCooldownUntil.get(job.printerProfileId);
      if (until !== undefined) {
        if (now() < until) {
          logger.debug("printer was not available a moment ago - leaving its queued jobs alone for now", { jobId: job.jobId, printerProfileId: job.printerProfileId });
          continue;
        }
        profileCooldownUntil.delete(job.printerProfileId);
      }
      const outcome = await processJob(job);
      if (outcome.printerNotAvailable) profileCooldownUntil.set(job.printerProfileId, now() + PROFILE_COOLDOWN_MS);
      else if (outcome.sent) profileCooldownUntil.delete(job.printerProfileId);
    }
    return { ok: true, ...(commandsOk !== undefined ? { commandsOk } : {}) };
  }

  /**
   * Returns `true` iff the commands fetch itself reached the cloud (an
   * individual command handler throwing is already caught and acked as
   * `failed` below - that's not a connectivity problem either). Returns
   * `false` only when `getCommands()` itself failed after cloud-client.ts's
   * own retries.
   */
  async function pollCommands(): Promise<boolean> {
    let commands;
    try {
      commands = await cloudClient.getCommands();
    } catch (err) {
      logger.warn("could not fetch remote commands this cycle", {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
    await runCommands(commands);
    return true;
  }

  /** Handles commands the cloud handed over (from `GET commands` or embedded in the claimable-jobs answer). Never throws. */
  async function runCommands(commands: RemoteCommandEnvelope[]): Promise<void> {
    for (const envelope of commands) {
      try {
        const result = await handleCommand(envelope, {
          localStoragePath: config.localStoragePath,
          spoolerMonitor,
          printerManager,
          jobQueue,
          logger,
          refreshHeartbeatNow: () => healthMonitor.sendHeartbeat().then(() => undefined),
          scheduleServiceRestart: () => {
            restartRequested = true;
          },
          runSelfUpdate: (onProgress) => performSelfUpdate({ ...createSelfUpdateDeps(logger), ...(onProgress ? { onProgress } : {}) }),
          runUpdateCheck: () => performUpdateCheck(createSelfUpdateDeps(logger)),
          reportProgress: async (commandId, result) => {
            try {
              await cloudClient.ackCommand(commandId, "progress", result);
            } catch (err) {
              logger.warn("could not report command progress", { commandId, error: err instanceof Error ? err.message : String(err) });
            }
          },
        });
        await cloudClient.ackCommand(envelope.id, result.status, result.result);
      } catch (err) {
        logger.error("command handling threw unexpectedly - acking as failed", {
          commandId: envelope.id,
          command: envelope.command,
          error: err instanceof Error ? err.message : String(err),
        });
        try {
          await cloudClient.ackCommand(envelope.id, "failed", { reason: "handler_exception" });
        } catch {
          // best effort
        }
      }
    }

    if (restartRequested) {
      logger.warn(
        "a restart was requested by a remote command (RESTART_AGENT_SERVICE, or a successful CHECK_FOR_UPDATE) - " +
          "exiting the process now, after the ack above, so the service manager can relaunch it",
      );
      // Give the ack request above a moment to actually flush over the network.
      await sleep(1000);
      process.exit(1);
    }
  }

  /** Epoch ms of the last heartbeat attempt (-Infinity = none yet, so the first cycle sends one at start-up). */
  let lastHeartbeatAttemptAt = Number.NEGATIVE_INFINITY;
  let lastHeartbeatOk = true;
  let heartbeatInFlight: Promise<void> | null = null;
  /** After a failed heartbeat, try again sooner than the normal interval (but never every cycle). */
  const HEARTBEAT_RETRY_MS = 10_000;

  /**
   * Starts a heartbeat in the background when one is due, and returns at once: a slow or failing heartbeat never
   * delays the job poll (it used to run in front of it every cycle). At most one is in flight. Due = at start-up,
   * then every `heartbeatIntervalSeconds` (sooner after a failure), and every cycle while this agent believes it is
   * paused so a resume is noticed as fast as before.
   */
  function startHeartbeatIfDue(intervalMs: number): void {
    if (heartbeatInFlight) return;
    const waitMs = healthMonitor.isPaused() ? 0 : lastHeartbeatOk ? intervalMs : Math.min(intervalMs, HEARTBEAT_RETRY_MS);
    if (now() - lastHeartbeatAttemptAt < waitMs) return;
    lastHeartbeatAttemptAt = now();
    heartbeatInFlight = healthMonitor
      .sendHeartbeat()
      .catch((err) => {
        logger.error("unexpected heartbeat error", { error: String(err) });
        return false;
      })
      .then((ok) => {
        lastHeartbeatOk = ok;
      })
      .finally(() => {
        heartbeatInFlight = null;
      });
  }

  /**
   * Runs one poll cycle and classifies it as a whole (see CycleOutcome doc comment). No sub-call ever throws by
   * contract, but each is still wrapped in its own `.catch()` here as defense in depth (docs/architecture.md sec 17:
   * this loop must never die from an unexpected exception) - a caught-here exception counts the same as that
   * sub-call reporting `false`.
   *
   * Normal mode (heartbeatIntervalSeconds > 0): ONE call per cycle - the claimable-jobs call also carries the pending
   * remote commands - plus a heartbeat in the background about every 30 s. While paused, the commands are fetched
   * separately (a paused agent does not ask for jobs) and the heartbeat goes every cycle, as before.
   * Rollback mode (heartbeatIntervalSeconds = 0, PRINTIO_HEARTBEAT_SECONDS=0): exactly the old three calls per cycle.
   */
  async function runOnce(): Promise<CycleOutcome> {
    const heartbeatMs = (config.heartbeatIntervalSeconds ?? 30) * 1000;
    if (heartbeatMs <= 0) {
      const heartbeatOk = await healthMonitor
        .sendHeartbeat()
        .catch((err) => {
          logger.error("unexpected heartbeat error", { error: String(err) });
          return false;
        });
      const commandsOk = await pollCommands().catch((err) => {
        logger.error("unexpected command-poll error", { error: String(err) });
        return false;
      });
      const claimableOk = await pollClaimableJobs().catch((err) => {
        logger.error("unexpected job-poll error", { error: String(err) });
        return false;
      });
      return classifyCycleOutcome([heartbeatOk, commandsOk, claimableOk]);
    }

    startHeartbeatIfDue(heartbeatMs);
    if (healthMonitor.isPaused()) {
      const commandsOk = await pollCommands().catch((err) => {
        logger.error("unexpected command-poll error", { error: String(err) });
        return false;
      });
      const claimableOk = await pollClaimableJobs().catch((err) => {
        logger.error("unexpected job-poll error", { error: String(err) });
        return false;
      });
      return classifyCycleOutcome([lastHeartbeatOk, commandsOk, claimableOk]);
    }
    const polled = await pollJobs(true).catch((err) => {
      logger.error("unexpected job-poll error", { error: String(err) });
      return { ok: false, commandsOk: false };
    });
    // The heartbeat's own result (from the latest finished one) still counts, so a cycle is judged as it always was.
    return classifyCycleOutcome([lastHeartbeatOk, polled.commandsOk ?? polled.ok, polled.ok]);
  }

  return {
    async start(): Promise<void> {
      logger.info("agent starting", {
        pollIntervalSeconds: config.pollIntervalSeconds,
        maxPollIntervalSeconds: config.maxPollIntervalSeconds,
      });
      await recoverInFlightJobs().catch((err) =>
        logger.error("startup reconciliation of in-flight jobs failed - continuing anyway", {
          error: err instanceof Error ? err.message : String(err),
        }),
      );

      let consecutiveFailures = 0;
      // One-time-only startup jitter (see computeNextPollDelayMs/start() doc
      // comment above the loop): applied to exactly the first sleep, so a
      // fleet of Agents that all boot at the same instant (a synchronized
      // Group Policy reboot, say) don't stay phase-locked on every later
      // cycle too - without ever delaying the very first heartbeat itself,
      // which still fires immediately below like it always has.
      let appliedStartupJitter = false;

      while (!stopped) {
        const outcome = await runOnce();
        const previousConsecutiveFailures = consecutiveFailures;
        consecutiveFailures = nextConsecutiveFailures(outcome, consecutiveFailures);

        if (outcome === "success" && previousConsecutiveFailures > 0) {
          logger.info("cloud cycle fully succeeded - resetting outer poll interval to the configured base", {
            previousConsecutiveFailures,
            pollIntervalSeconds: config.pollIntervalSeconds,
          });
        }

        // An admin can change the speed on the website (Print servers page); it arrives with the heartbeat.
        const baseSeconds = effectivePollSeconds(config.pollIntervalSeconds, healthMonitor.adminPollSeconds?.() ?? null);
        let delayMs = computeNextPollDelayMs(
          consecutiveFailures,
          baseSeconds,
          Math.max(config.maxPollIntervalSeconds, baseSeconds),
        );

        if (outcome === "failure") {
          logger.warn("cloud cycle failed entirely (heartbeat, commands, and claimable-jobs all unreachable) - backing off the outer poll interval", {
            consecutiveFailures,
            nextPollDelayMs: delayMs,
          });
        }

        if (!appliedStartupJitter) {
          appliedStartupJitter = true;
          const jitterMs = Math.floor(Math.random() * config.pollIntervalSeconds * 1000);
          logger.info("adding one-time startup jitter before the first poll sleep - avoids a synchronized fleet reboot staying phase-locked on every later cycle", {
            jitterMs,
          });
          delayMs += jitterMs;
        }

        if (cloudClient.consecutiveAuthFailures >= AUTH_FAILURE_THRESHOLD) {
          logger.warn("the cloud keeps refusing this agent's credentials (revoked or re-enrolled?) - polling only every ~10 minutes until that changes", {
            consecutiveAuthFailures: cloudClient.consecutiveAuthFailures,
          });
        }
        await sleep(nextSleepMs(delayMs, cloudClient.consecutiveAuthFailures));
      }
    },
    stop(): void {
      stopped = true;
    },
    // Exposed so the release/cooldown behaviour can be tested without the sleeping poll loop.
    processJob,
    pollClaimableJobs,
    runOnce,
    recoverInFlightJobs,
  };
}
