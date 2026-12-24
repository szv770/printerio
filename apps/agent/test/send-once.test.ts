/**
 * A job must never print twice, and a cancelled job must not print. A small in-memory "website" that applies the same
 * status rules as the real routes (shared canTransition, lease owner, the sweep) with a fake clock, against the real
 * orchestrator, job queue and send ledger on a real temp directory. Only the two senders are replaced (they count).
 */
import http from "node:http";
import net from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { canTransition, type JobState } from "@printio/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createOrchestrator } from "../src/orchestrator.js";
import { createJobQueue } from "../src/job-queue.js";
import { createLogger } from "../src/logger.js";
import { CloudApiError, CloudNetworkError, PrintExecutionError } from "../src/errors.js";
import type { CloudClient } from "../src/cloud-client.js";

const logger = createLogger({ level: "error" });
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const LEASE_MS = 10 * 60_000;
const MID_FLIGHT = ["downloading", "downloaded", "printing", "submitted_to_spooler"];

type Path = "raw" | "windows";

let dir: string;
let fileServer: http.Server;
let filePort: number;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "printio-once-"));
  fileServer = http.createServer((_req, res) => {
    res.setHeader("content-length", PDF.length);
    res.end(PDF);
  });
  await new Promise<void>((r) => fileServer.listen(0, "127.0.0.1", r));
  filePort = (fileServer.address() as net.AddressInfo).port;
});
afterEach(async () => {
  await new Promise((r) => fileServer.close(r));
  rmSync(dir, { recursive: true, force: true });
});

function world(kind: Path) {
  const w = {
    kind,
    now: 1_000_000,
    offline: false,
    autoRetry: false,
    status: "approved" as JobState,
    leased: false,
    leaseEnd: 0,
    attempts: 0,
    maxAttempts: 3,
    personRetry: null as string | null,
    markedSending: false,
    error: null as string | null,
    /** Every time something was handed to a printer. */
    sends: 0,
    /** What the "website" runs before answering a download-url / status request. */
    onDownloadUrl: undefined as undefined | (() => void),
    onReport: undefined as undefined | ((status: string) => void),
    /** Overrides what the next raw send answers. */
    rawResult: undefined as undefined | (() => unknown),
    windowsResult: undefined as undefined | (() => unknown),
    preSendFailure: null as unknown,
    downloadUrlFailure: null as unknown,

    reachable() {
      if (w.offline) throw new CloudNetworkError("offline");
    },
    /** The website's sweep: an expired lease puts a claimed job back and fails a mid-flight one. */
    sweep() {
      if (w.now <= w.leaseEnd) return;
      if (w.status === "claimed") {
        w.status = "approved";
        w.leased = false;
      } else if (MID_FLIGHT.includes(w.status)) {
        w.status = "failed";
        w.attempts += 1;
        w.requeueIfAuto();
      }
    },
    requeueIfAuto() {
      if (w.status === "failed" && w.autoRetry && w.attempts < w.maxAttempts && !w.error?.startsWith("[printio:may-have-printed]")) {
        w.status = "approved";
        w.leased = false;
      }
    },
    tryAgain() {
      expect(w.status).toBe("failed");
      w.status = "approved";
      w.leased = false;
      w.personRetry = `event-${w.now}`;
    },
    /** Admin cancel, as lib/jobs/lifecycle.ts decides it. */
    cancel(): boolean {
      if (!["approved", "failed", "claimed", "downloading", "downloaded"].includes(w.status)) return false;
      if (w.status === "claimed" && w.markedSending) return false;
      w.status = "cancelled";
      return true;
    },
    outage() {
      w.now += LEASE_MS + 60_000;
      w.sweep();
      w.offline = false;
    },
  };
  return w;
}
type World = ReturnType<typeof world>;

function cloudFor(w: World): CloudClient {
  const owned = () => {
    if (!w.leased) throw new CloudApiError("You do not hold the lease on this job.", "no_lease", 403);
  };
  return {
    async claimJob() {
      w.reachable();
      if (w.status !== "approved") return { ok: false as const, reason: "already_claimed" };
      w.status = "claimed";
      w.leased = true;
      w.markedSending = false;
      w.leaseEnd = w.now + LEASE_MS;
      return { ok: true as const, leaseExpiresAt: new Date(w.leaseEnd).toISOString(), personRetry: w.personRetry };
    },
    async getDownloadUrl(jobId: string) {
      if (w.downloadUrlFailure) throw w.downloadUrlFailure;
      w.reachable();
      owned();
      if (w.status !== "claimed") throw new CloudApiError("wrong state", "wrong_state", 409);
      const answer = {
        downloadUrl: `http://127.0.0.1:${filePort}/f.pdf`,
        expiresInSeconds: 300,
        fileName: "a.pdf",
        jobStatus: "claimed" as const,
        printRequest: {
          jobId,
          printerProfileId: "prof1",
          windowsQueueName: w.kind === "windows" ? "Office" : "",
          pageCount: 1,
          copies: 1,
          colorMode: "bw" as const,
          duplex: false,
          paperSize: "letter",
          finishing: { staple: false, booklet: false, punch: false },
          ...(w.kind === "raw" ? { raw: { host: "127.0.0.1", port: 9100, staplePosition: "top-left" as const, bindingSide: "left" as const, jobName: "a" } } : {}),
        },
      };
      w.onDownloadUrl?.();
      return answer;
    },
    async reportStatus(_jobId: string, status: JobState, message?: string) {
      w.onReport?.(status);
      if (w.preSendFailure && ["downloading", "downloaded", "printing"].includes(status)) throw w.preSendFailure;
      w.reachable();
      owned();
      if (w.status === status) return;
      if (!canTransition(w.status, status)) throw new CloudApiError(`Cannot transition from '${w.status}' to '${status}'.`, "illegal_transition", 409);
      w.status = status;
      if (message) w.error = status === "failed" ? message : null;
      if (status === "failed") {
        w.attempts += 1;
        w.requeueIfAuto();
      }
    },
    async confirmSend() {
      w.onReport?.("sending");
      if (w.preSendFailure) throw w.preSendFailure;
      w.reachable();
      owned();
      if (w.status !== "claimed") throw new CloudApiError("not claimed", "wrong_state", 409);
      w.markedSending = true;
    },
    async releaseJob() {
      w.reachable();
      owned();
      w.status = "approved";
      w.leased = false;
      return { ok: true as const, outcome: "waiting" as const, tries: 1, retryAt: new Date(w.now).toISOString() };
    },
    async getClaimableJobs() {
      w.reachable();
      return w.status === "approved" ? [{ jobId: "job-1", printerProfileId: "prof1", jobNumber: "JOB-1" }] : [];
    },
  } as unknown as CloudClient;
}

/** A fresh agent process over the same disk. */
function agent(w: World) {
  const jobQueue = createJobQueue(dir, logger);
  const orch = createOrchestrator({
    allowLocalDownloads: true,
    config: { localStoragePath: dir, pollIntervalSeconds: 1, maxPollIntervalSeconds: 2, spoolerPollIntervalMs: 1, spoolerTimeoutSeconds: 1, sumatraPath: "unused", printFitMode: "fit" } as never,
    cloudClient: cloudFor(w),
    jobQueue,
    printerManager: {} as never,
    spoolerMonitor: {
      listQueueJobs: (() => {
        let calls = 0;
        return async (_q: string) => (calls++ % 2 === 0 ? [] : [{ id: calls, documentName: "job-1-a.pdf", submittedTime: "2026-01-01T00:00:00Z" }]);
      })(),
      pollUntilTerminal: async () => ({ outcome: "completed", reason: "done", rawStatus: "Printed" }),
    } as never,
    healthMonitor: { isPaused: () => false, sendHeartbeat: async () => true } as never,
    logger,
    now: () => w.now,
    sleep: async (ms: number) => {
      w.now += ms;
    },
    checkRawTarget: async (t) => ({ ok: true as const, ...t }),
    rawPrint: (async () => {
      w.sends += 1;
      return w.rawResult ? w.rawResult() : { ok: true, bytesSent: 10 };
    }) as never,
    windowsPrint: (async () => {
      w.sends += 1;
      return w.windowsResult ? w.windowsResult() : { exitCode: 0, stdout: "", stderr: "", durationMs: 1 };
    }) as never,
  });
  return { orch, jobQueue };
}

/** The cloud goes away the moment something is handed to the printer. */
function dropCloudAtSend(w: World) {
  const go = () => {
    w.offline = true;
    return w.kind === "raw" ? { ok: true, bytesSent: 10 } : { exitCode: 0, stdout: "", stderr: "", durationMs: 1 };
  };
  if (w.kind === "raw") w.rawResult = go;
  else w.windowsResult = go;
}

const downloads = () => (existsSync(path.join(dir, "downloads")) ? readdirSync(path.join(dir, "downloads")) : []);

describe.each<Path>(["raw", "windows"])("never twice, %s path", (kind) => {
  it("send, reports fail, lease expires, sweep re-queues, connection returns, re-claim: exactly one send", async () => {
    const w = world(kind);
    w.autoRetry = true; // a mid-flight job is failed by the sweep and re-queued automatically
    const { orch } = agent(w);
    dropCloudAtSend(w);
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    w.outage();
    expect(w.status).toBe("approved");
    await orch.pollClaimableJobs(); // the late reports are refused; the job is claimed again
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("completed");
  });

  it("the same across an agent restart", async () => {
    const w = world(kind);
    w.autoRetry = true;
    dropCloudAtSend(w);
    await agent(w).orch.pollClaimableJobs();
    w.outage();
    const second = agent(w);
    await second.orch.recoverInFlightJobs();
    await second.orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("completed");
  });

  it("crash between 'about to send' and 'sent': never sent again by itself, failed with words to check the printer", async () => {
    const w = world(kind);
    w.autoRetry = true;
    const hang = () => new Promise(() => {});
    if (kind === "raw") w.rawResult = hang;
    else w.windowsResult = hang;
    void agent(w).orch.pollClaimableJobs();
    await expect.poll(() => w.sends).toBe(1);
    w.outage();
    w.rawResult = w.windowsResult = undefined;
    const second = agent(w);
    await second.orch.recoverInFlightJobs();
    await second.orch.pollClaimableJobs();
    await second.orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("failed");
    expect(w.error).toMatch(/^\[printio:may-have-printed\] .*may already have printed.*Check the printer/i);

    // A person who has looked at the printer and presses Try again gets their print.
    w.tryAgain();
    await second.orch.pollClaimableJobs();
    expect(w.sends).toBe(2);
    expect(w.status).toBe("completed");
  });

  it("a person's Try again of a job that was sent prints again; an automatic re-queue after that does not", async () => {
    const w = world(kind);
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    w.status = "failed"; // e.g. the sweep or the printer said so
    w.tryAgain();
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(2);
    w.status = "approved"; // re-queued by the system, no person involved
    w.leased = false;
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(2);
    expect(w.status).toBe("completed");
  });

  it("cancel after pick-up prints nothing and leaves nothing behind", async () => {
    const w = world(kind);
    w.onDownloadUrl = () => expect(w.cancel()).toBe(true);
    const { orch, jobQueue } = agent(w);
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(0);
    expect(w.status).toBe("cancelled");
    expect(downloads()).toEqual([]);
    expect(jobQueue.getJob("job-1")).toBeUndefined();
  });

  it("cancel just before the last check prints nothing; cancel after it is refused", async () => {
    const w = world(kind);
    const last = kind === "raw" ? "sending" : "printing";
    w.onReport = (s) => {
      if (s === last) expect(w.cancel()).toBe(true);
    };
    await agent(w).orch.pollClaimableJobs();
    expect(w.sends).toBe(0);

    const w2 = world(kind);
    const late = () => {
      expect(w2.cancel()).toBe(false);
      return kind === "raw" ? { ok: true, bytesSent: 10 } : { exitCode: 0, stdout: "", stderr: "", durationMs: 1 };
    };
    if (kind === "raw") w2.rawResult = late;
    else w2.windowsResult = late;
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    await agent(w2).orch.pollClaimableJobs();
    expect(w2.sends).toBe(1);
    expect(w2.status).toBe("completed");
  });

  it("cloud unreachable right before the send: prints once after a few seconds at most, and reports later", async () => {
    const w = world(kind);
    w.onDownloadUrl = () => (w.offline = true);
    const { orch } = agent(w);
    const started = w.now;
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.now - started).toBeGreaterThan(0);
    expect(w.now - started).toBeLessThanOrEqual(6_000);
    w.offline = false;
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("completed");
  });

  it("the website's database drops before the send (5xx on every report): prints once", async () => {
    const w = world(kind);
    w.preSendFailure = new CloudApiError("Failed to read the job.", "internal_error", 500);
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    w.preSendFailure = null;
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("completed");
  });

  it("5xx while asking for the download link: the job waits instead of failing, then prints once", async () => {
    const w = world(kind);
    w.downloadUrlFailure = new CloudApiError("Failed to read the job.", "internal_error", 500);
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    expect(w.status).toBe("approved");
    w.downloadUrlFailure = null;
    w.now += 60_000;
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("completed");
  });

  it("cloud unreachable, but the job was already sent once: the ledger still blocks it", async () => {
    const w = world(kind);
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    w.status = "approved";
    w.leased = false;
    w.preSendFailure = new CloudNetworkError("down");
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
  });

  it.each([
    ["server key revoked", new CloudApiError("x", "unauthenticated", 401)],
    ["not ours any more", new CloudApiError("x", "no_lease", 403)],
    ["not found", new CloudApiError("x", "not_found", 404)],
    ["cancelled", new CloudApiError("x", "illegal_transition", 409)],
  ])("a definite refusal (%s) prints nothing", async (_n, error) => {
    const w = world(kind);
    w.preSendFailure = error;
    const { orch, jobQueue } = agent(w);
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(0);
    expect(downloads()).toEqual([]);
    expect(jobQueue.getJob("job-1")).toBeUndefined();
  });

  it.each([
    ["500", new CloudApiError("x", "internal_error", 500)],
    ["429", new CloudApiError("x", "rate_limited", 429)],
    ["timeout 408", new CloudApiError("x", "HTTP_408", 408)],
    ["a proxy's own 403 page", new CloudApiError("x", "HTTP_403", 403)],
    ["an older website", new CloudApiError("x", "invalid_status", 400)],
  ])("%s is not a refusal: prints once", async (_n, error) => {
    const w = world(kind);
    w.preSendFailure = error;
    await agent(w).orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
  });

  it("'about to send' cannot be written to disk: nothing is sent", async () => {
    const w = world(kind);
    mkdirSync(path.join(dir, `send-ledger.json.tmp-${process.pid}`));
    await agent(w).orch.pollClaimableJobs();
    expect(w.sends).toBe(0);
    expect(w.status).toBe("failed");
  });

  it("the ledger exists but cannot be read: nothing is sent", async () => {
    const w = world(kind);
    mkdirSync(path.join(dir, "send-ledger.json"));
    await agent(w).orch.pollClaimableJobs();
    expect(w.sends).toBe(0);
  });
});

describe("a send that definitely never reached the printer stays retryable", () => {
  it("raw: connection refused releases the job and it is sent on the next try", async () => {
    const w = world("raw");
    w.rawResult = () => ({ ok: false, reason: "refused", failure: { kind: "connect_refused" } });
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    w.rawResult = undefined;
    w.now += 60_000;
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(2);
    expect(w.status).toBe("completed");
  });

  it("raw: every byte sent but no answer from the printer is NOT sent again by an automatic retry", async () => {
    const w = world("raw");
    w.autoRetry = true;
    w.rawResult = () => ({ ok: false, reason: "no close", failure: { kind: "write_timeout", flushed: true } });
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    w.rawResult = undefined;
    await orch.pollClaimableJobs();
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("failed");
  });

  it("windows: SumatraPDF could not run or refused the job, so an automatic retry prints", async () => {
    const w = world("windows");
    w.autoRetry = true;
    w.windowsResult = () => ({ exitCode: 1, stdout: "", stderr: "", durationMs: 1 });
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    w.windowsResult = () => {
      throw new PrintExecutionError("SumatraPDF process error", { cause: "ENOENT" });
    };
    await orch.pollClaimableJobs();
    w.windowsResult = undefined;
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(3);
    expect(w.status).toBe("completed");
  });

  it("windows: SumatraPDF killed on timeout may have spooled, so an automatic retry does not print", async () => {
    const w = world("windows");
    w.autoRetry = true;
    w.windowsResult = () => {
      throw new PrintExecutionError("SumatraPDF timed out after 120000ms", { maybeSent: true });
    };
    const { orch } = agent(w);
    await orch.pollClaimableJobs();
    w.windowsResult = undefined;
    await orch.pollClaimableJobs();
    await orch.pollClaimableJobs();
    expect(w.sends).toBe(1);
    expect(w.status).toBe("failed");
  });
});
