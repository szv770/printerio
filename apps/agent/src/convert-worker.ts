/**
 * The convert worker: Word / Excel / PowerPoint files a member of THIS school picked on the website's print page are made into
 * PDFs here, in the agent (the limited printio-svc account), never in the website, which runs as SYSTEM
 * (docs/PLAN-2026-12-08.md section 3 and its security note; migration 0059).
 *
 * Every few seconds it asks the website for a waiting conversion (POST conversions/claim: only its own school's, leased to it),
 * downloads the member's file through the website (never from an address the cloud sends), converts it with LibreOffice
 * (soffice.ts: shell:false, fixed arguments, fresh profile with macros off, 60 s limit with kill, one at a time, temp files
 * deleted) and posts the PDF back (complete) or a short code (fail: not_installed / timeout / failed / not_office / too_large).
 * When LibreOffice is not installed it still claims, and answers not_installed at once, so the member reads the plain
 * "converter is not installed yet" message instead of waiting.
 *
 * Isolation from printing (same shape as library-worker.ts): its own timer (unref'd), concurrency 1, never awaited by any other
 * loop, every entry point catches and logs, and its cloud calls do not feed `consecutiveAuthFailures`.
 * ON by default; PRINTIO_CONVERT_WORKER=0 (or false) in the agent's .env turns it off.
 */

import { CloudApiError } from "./errors.js";
import type { ConversionEnvelope } from "./cloud-client.js";
import type { Logger } from "./logger.js";
import { convertOfficeToPdf, isOfficeExtension, type OfficeConvertResult, type OfficeExtension } from "./soffice.js";

/** Look for a waiting file this often while idle: a member is watching a "Converting..." line. */
export const IDLE_MS = 5_000;
export const INITIAL_DELAY_MS = 10_000;
export const AFTER_JOB_MS = 500;
export const MAX_BACKOFF_MS = 5 * 60_000;
/** 403 (not allowed) or 404 (a website without this endpoint yet): ask again only this rarely. */
export const REFUSED_MS = 10 * 60_000;
/** The biggest file the worker downloads (the website's own upload limit is at most this). */
export const MAX_SOURCE_BYTES = 100 * 1024 * 1024;

export interface ConvertCloud {
  claimConversion(): Promise<ConversionEnvelope | null>;
  downloadConversionSource(conversionId: string, maxBytes: number): Promise<Uint8Array>;
  completeConversion(conversionId: string, pdf: Uint8Array): Promise<void>;
  failConversion(conversionId: string, code: string): Promise<void>;
}

export interface ConvertWorkerDeps {
  cloud: ConvertCloud;
  logger: Logger;
  convert?: (bytes: Uint8Array, ext: OfficeExtension) => Promise<OfficeConvertResult>;
}

export interface ConvertWorker {
  start(): void;
  stop(): void;
  /** One look for work; resolves with the delay before the next look. Exposed for tests. */
  tick(): Promise<number>;
}

export function createConvertWorker(deps: ConvertWorkerDeps): ConvertWorker {
  const convert = deps.convert ?? ((b, e) => convertOfficeToPdf(b, e));
  let timer: NodeJS.Timeout | null = null;
  let stopped = true;
  let busy = false;
  let errors = 0;

  const log = (level: "info" | "warn" | "error" | "debug", msg: string, extra?: Record<string, unknown>) => {
    try {
      deps.logger[level](msg, extra);
    } catch {
      /* a throwing logger cannot escape */
    }
  };

  const fail = async (id: string, code: string) => {
    try {
      await deps.cloud.failConversion(id, code);
    } catch (err) {
      log("warn", "could not report a failed conversion", { conversionId: id, code, error: err instanceof Error ? err.message : String(err) });
    }
  };

  async function tick(): Promise<number> {
    if (busy) return IDLE_MS;
    busy = true;
    try {
      let job: ConversionEnvelope | null;
      try {
        job = await deps.cloud.claimConversion();
      } catch (err) {
        if (err instanceof CloudApiError && (err.status === 403 || err.status === 404 || err.status === 401)) {
          if (errors === 0) log("warn", "the website does not hand this server conversions; asking again in 10 minutes", { status: err.status });
          errors += 1;
          return REFUSED_MS;
        }
        errors += 1;
        const delay = Math.min(IDLE_MS * 2 ** Math.min(errors, 10), MAX_BACKOFF_MS);
        if (errors === 1) log("warn", "could not ask the website for conversions", { error: err instanceof Error ? err.message : String(err) });
        return delay;
      }
      errors = 0;
      if (!job) return IDLE_MS;

      const id = job.conversionId;
      if (!isOfficeExtension(job.ext)) {
        await fail(id, "not_office");
        return AFTER_JOB_MS;
      }
      let bytes: Uint8Array;
      try {
        bytes = await deps.cloud.downloadConversionSource(id, MAX_SOURCE_BYTES);
      } catch (err) {
        const tooLarge = err instanceof CloudApiError && err.status === 413;
        log("warn", "could not download a file to convert", { conversionId: id, error: err instanceof Error ? err.message : String(err) });
        await fail(id, tooLarge ? "too_large" : "failed");
        return AFTER_JOB_MS;
      }
      const started = Date.now();
      const result = await convert(bytes, job.ext);
      if (!result.ok) {
        log(result.code === "not_installed" ? "warn" : "info", "conversion failed", { conversionId: id, ext: job.ext, code: result.code, detail: result.detail });
        await fail(id, result.code);
        return AFTER_JOB_MS;
      }
      try {
        await deps.cloud.completeConversion(id, result.pdf);
        log("info", "file converted to PDF", { conversionId: id, ext: job.ext, ms: Date.now() - started, bytes: result.pdf.length });
      } catch (err) {
        log("warn", "could not send a converted PDF", { conversionId: id, error: err instanceof Error ? err.message : String(err) });
        await fail(id, "failed");
      }
      return AFTER_JOB_MS;
    } catch (err) {
      log("error", "convert worker tick failed", { error: err instanceof Error ? err.message : String(err) });
      return IDLE_MS;
    } finally {
      busy = false;
    }
  }

  const schedule = (ms: number) => {
    if (stopped) return;
    timer = setTimeout(() => {
      tick()
        .then(schedule, () => schedule(IDLE_MS))
        .catch(() => {});
    }, ms);
    timer.unref?.();
  };

  return {
    tick,
    start() {
      if (!stopped) return;
      stopped = false;
      schedule(INITIAL_DELAY_MS);
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

export function startConvertWorker(opts: ConvertWorkerDeps & { enabled: boolean }): ConvertWorker | null {
  const { enabled, ...deps } = opts;
  if (!enabled) {
    try {
      deps.logger.info("convert worker is off (PRINTIO_CONVERT_WORKER=0): Word, Excel and PowerPoint files are not converted here");
    } catch {
      /* ignore */
    }
    return null;
  }
  try {
    const worker = createConvertWorker(deps);
    worker.start();
    return worker;
  } catch (err) {
    try {
      deps.logger.error("convert worker could not be started - continuing without it", { error: err instanceof Error ? err.message : String(err) });
    } catch {
      /* ignore */
    }
    return null;
  }
}
