/**
 * The "already sent" list: which jobs this machine has handed (or was about to hand) to a printer. It is kept apart
 * from job-queue.ts on purpose: it is NOT removed when a status report is refused, when the queue prunes a finished
 * job, or by a remote command. Written around every send on both paths and checked after every claim, so a job the web
 * app puts back in the queue is not printed again.
 *
 * Keyed by job id. "Try again" re-uses the job id, so each entry also remembers the person's latest "Try again" the
 * web app had told us about (`personRetry`, from the claim answer): a newer one means a person asked for another
 * print. Automatic re-queues never change it. ("Print again" creates a new job id.)
 */

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Logger } from "./logger.js";

export const LEDGER_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const LEDGER_MAX_ENTRIES = 5000;

export interface SendEntry {
  /** "sending" = written before the first byte and never confirmed: after a crash, nobody knows what was printed. */
  state: "sending" | "sent";
  personRetry: string | null;
  at: number;
  /** Set when the job was sent but did not end well; reported again instead of "completed". */
  failed?: string;
}

export interface SendLedger {
  get(jobId: string): SendEntry | undefined;
  /** Records "about to send", flushed to disk. Throws when it cannot: the caller must then NOT send. */
  begin(jobId: string, personRetry: string | null): void;
  markSent(jobId: string, failed?: string): void;
  /** The send definitely never reached the printer: the job may be sent again. */
  clear(jobId: string): void;
}

/** True when this claim must not send: it was sent (or may have been) and no person has asked again since. */
export function alreadySent(entry: SendEntry | undefined, personRetry: string | null | undefined): entry is SendEntry {
  if (!entry) return false;
  return !(typeof personRetry === "string" && personRetry !== entry.personRetry);
}

export function createSendLedger(localStoragePath: string, logger: Logger, now: () => number = Date.now): SendLedger {
  const filePath = path.join(localStoragePath, "send-ledger.json");
  let entries: Map<string, SendEntry> | null = null;

  /** Throws when the file exists but cannot be read: treating that as "nothing was sent" could print twice. */
  function load(): Map<string, SendEntry> {
    if (entries) return entries;
    if (!existsSync(filePath)) return (entries = new Map());
    const text = readFileSync(filePath, "utf8");
    try {
      const parsed = JSON.parse(text) as { jobs: Record<string, SendEntry> };
      return (entries = new Map(Object.entries(parsed.jobs)));
    } catch (err) {
      logger.error("the already-sent list is damaged - keeping a copy and starting a new one", { error: String(err) });
      renameSync(filePath, `${filePath}.damaged-${now()}`);
      return (entries = new Map());
    }
  }

  function persist(map: Map<string, SendEntry>): void {
    const cutoff = now() - LEDGER_KEEP_MS;
    for (const [id, e] of map) if (e.at < cutoff) map.delete(id);
    // Insertion order is age order (set() below re-inserts), so the first keys are the oldest.
    for (const id of map.keys()) {
      if (map.size <= LEDGER_MAX_ENTRIES) break;
      map.delete(id);
    }
    mkdirSync(localStoragePath, { recursive: true });
    const tmpPath = `${filePath}.tmp-${process.pid}`;
    const fd = openSync(tmpPath, "w");
    try {
      writeFileSync(fd, JSON.stringify({ jobs: Object.fromEntries(map) }), "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmpPath, filePath);
  }

  function set(jobId: string, entry: SendEntry): void {
    const map = load();
    map.delete(jobId);
    map.set(jobId, entry);
    persist(map);
  }

  /** After the send, a disk problem must not stop the job: the "sending" entry already on disk blocks a second one. */
  function quietly(what: string, jobId: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      logger.error(`could not ${what} in the already-sent list`, { jobId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    get(jobId) {
      return load().get(jobId);
    },
    begin(jobId, personRetry) {
      try {
        set(jobId, { state: "sending", personRetry, at: now() });
      } catch (err) {
        entries = null; // what is in memory is not what is on disk
        throw new Error(
          `This print server could not record that it was about to send the job, so nothing was sent: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    markSent(jobId, failed) {
      quietly("mark a job sent", jobId, () => {
        const prior = load().get(jobId);
        set(jobId, { state: "sent", personRetry: prior?.personRetry ?? null, at: now(), ...(failed ? { failed } : {}) });
      });
    },
    clear(jobId) {
      quietly("remove a job", jobId, () => {
        const map = load();
        if (map.delete(jobId)) persist(map);
      });
    },
  };
}
