import http from "node:http";
import net from "node:net";
import { mkdtempSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOrchestrator } from "../src/orchestrator.js";
import { createJobQueue } from "../src/job-queue.js";
import { createLogger } from "../src/logger.js";
import { CloudApiError, CloudNetworkError } from "../src/errors.js";
import type { ClaimableJob, CloudClient } from "../src/cloud-client.js";

const logger = createLogger({ level: "error" });

const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

interface Harness {
  dir: string;
  fileServer: http.Server;
  filePort: number;
  /** What the "document download" answers. */
  fileBody: Buffer;
  fileStatus: number;
  printerServers: net.Server[];
}

let h: Harness;
const sockets = new Set<net.Socket>();

async function startFileServer(): Promise<void> {
  h.fileServer = http.createServer((_req, res) => {
    res.statusCode = h.fileStatus;
    res.setHeader("content-length", h.fileBody.length);
    res.end(h.fileBody);
  });
  await new Promise<void>((r) => h.fileServer.listen(0, "127.0.0.1", r));
  h.filePort = (h.fileServer.address() as net.AddressInfo).port;
}

async function startPrinter(onConn: (s: net.Socket) => void = () => {}): Promise<{ port: number; received: Buffer[] }> {
  const received: Buffer[] = [];
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on("data", (d) => received.push(d));
    s.on("error", () => {});
    onConn(s);
  });
  h.printerServers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as net.AddressInfo).port, received };
}

/** A port nothing listens on: connecting is refused immediately (a printer that is off but whose IP answers). */
async function closedPort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise((r) => s.close(r));
  return port;
}

interface CloudOpts {
  /** What getDownloadUrl says the job's status is ("claimed" = current server, "downloading" = old server). */
  jobStatus?: "claimed" | "downloading";
  rawPort: number;
  /** The raw host the cloud names (default 127.0.0.1, the in-process test printer). */
  rawHost?: string;
  profile?: string;
  releaseResult?: unknown | (() => unknown);
  claim?: () => unknown;
  finishing?: { staple: boolean; booklet: boolean; punch: boolean };
  downloadUrlPath?: string;
  /** While set, reportStatus throws it (a network outage / a 409), without recording the report as delivered. */
  failReports?: { current: unknown | null };
  /** printRequest.expectedPages (current servers send it; absent = older server). */
  expectedPages?: number;
}

function fakeCloud(o: CloudOpts) {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  /** Status reports the web app actually received, in order. */
  const reported: string[] = [];
  const log = (fn: string, ...args: unknown[]) => calls.push({ fn, args });
  const client = {
    async claimJob(jobId: string) {
      log("claimJob", jobId);
      if (o.claim) return o.claim();
      return { ok: true as const, leaseExpiresAt: new Date(Date.now() + 600_000).toISOString() };
    },
    async getDownloadUrl(jobId: string, opts?: { keepClaimed?: boolean }) {
      log("getDownloadUrl", jobId, opts);
      return {
        downloadUrl: `http://127.0.0.1:${h.filePort}${o.downloadUrlPath ?? "/f.pdf"}`,
        expiresInSeconds: 300,
        fileName: "a.pdf",
        jobStatus: o.jobStatus ?? "claimed",
        printRequest: {
          jobId,
          printerProfileId: o.profile ?? "prof1",
          windowsQueueName: "",
          pageCount: 1,
          copies: 1,
          colorMode: "bw" as const,
          duplex: false,
          paperSize: "letter",
          finishing: o.finishing ?? { staple: false, booklet: false, punch: false },
          ...(o.expectedPages !== undefined ? { expectedPages: o.expectedPages } : {}),
          raw: { host: o.rawHost ?? "127.0.0.1", port: o.rawPort, staplePosition: "top-left" as const, bindingSide: "left" as const, jobName: "a" },
        },
      };
    },
    async reportStatus(jobId: string, status: string, message?: string) {
      log("reportStatus", jobId, status, message);
      if (o.failReports?.current) throw o.failReports.current;
      reported.push(`${jobId}:${status}`);
    },
    async confirmSend(jobId: string) {
      log("confirmSend", jobId);
    },
    async releaseJob(jobId: string, kind: string, detail?: string) {
      log("releaseJob", jobId, kind, detail);
      const r = typeof o.releaseResult === "function" ? (o.releaseResult as () => unknown)() : o.releaseResult;
      if (r instanceof Error) throw r;
      return r ?? { outcome: "waiting", tries: 1, retryAt: new Date(Date.now() + 30_000).toISOString() };
    },
    async getClaimableJobs() {
      return [];
    },
  };
  return { client: client as unknown as CloudClient, calls, reported };
}

const statuses = (calls: Array<{ fn: string; args: unknown[] }>) => calls.filter((c) => c.fn === "reportStatus").map((c) => c.args[1]);
const fns = (calls: Array<{ fn: string; args: unknown[] }>) => calls.map((c) => c.fn);

function makeOrchestrator(
  cloud: CloudClient,
  extra: Record<string, unknown> = {},
  claimable: ClaimableJob[] = [],
) {
  const jobQueue = createJobQueue(h.dir, logger);
  const cloudWithList = Object.assign(Object.create(cloud as object), { getClaimableJobs: async () => claimable }) as CloudClient;
  const orch = createOrchestrator({
    allowLocalDownloads: true,
    config: { localStoragePath: h.dir, pollIntervalSeconds: 1, maxPollIntervalSeconds: 2 } as never,
    cloudClient: cloudWithList,
    jobQueue,
    printerManager: {} as never,
    spoolerMonitor: {} as never,
    healthMonitor: { isPaused: () => false, sendHeartbeat: async () => true } as never,
    logger,
    // These tests send to an in-process printer on 127.0.0.1, which the real raw-host policy (F8) refuses; the
    // policy has its own describe at the bottom of this file that turns it back on.
    checkRawTarget: async (t: { host: string; port: number }) => ({ ok: true as const, ...t }),
    ...extra,
  } as never);
  return { orch, jobQueue };
}

const job = (n: number, profile = "prof1"): ClaimableJob => ({ jobId: `job-${n}`, printerProfileId: profile, jobNumber: `JOB-${n}` });

beforeEach(async () => {
  h = {
    dir: mkdtempSync(path.join(tmpdir(), "printio-orch-")),
    fileServer: undefined as never,
    filePort: 0,
    fileBody: PDF_BYTES,
    fileStatus: 200,
    printerServers: [],
  };
  await startFileServer();
});
afterEach(async () => {
  for (const s of sockets) s.destroy();
  sockets.clear();
  await Promise.all([...h.printerServers.map((s) => new Promise((r) => s.close(r))), new Promise((r) => h.fileServer.close(r))]);
  rmSync(h.dir, { recursive: true, force: true });
});

describe("raw job, current server (job stays claimed while it is sent)", () => {
  it("success: asks to keep the job claimed, sends the bytes, then reports the legal chain claimed -> ... -> completed", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const { client, calls } = fakeCloud({ rawPort: printer.port });
    const { orch, jobQueue } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(calls.find((c) => c.fn === "getDownloadUrl")?.args[1]).toEqual({ keepClaimed: true });
    expect(statuses(calls)).toEqual(["downloading", "downloaded", "printing", "submitted_to_spooler", "completed"]);
    expect(fns(calls)).not.toContain("releaseJob");
    expect(Buffer.concat(printer.received).includes(PDF_BYTES)).toBe(true);
    expect(jobQueue.getJob("job-1")).toBeUndefined();
    expect(readdirSync(path.join(h.dir, "downloads"))).toEqual([]);
  });

  it("the printer refuses the connection (off): the job is RELEASED as 'unavailable', never reported failed, nothing left behind", async () => {
    const { client, calls } = fakeCloud({ rawPort: await closedPort() });
    const { orch, jobQueue } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(calls.filter((c) => c.fn === "releaseJob").map((c) => c.args.slice(0, 2))).toEqual([["job-1", "unavailable"]]);
    expect(statuses(calls)).toEqual([]);
    expect(jobQueue.getJob("job-1")).toBeUndefined();
    expect(existsSync(path.join(h.dir, "downloads")) ? readdirSync(path.join(h.dir, "downloads")) : []).toEqual([]);
  });

  it("the printer stops reading and not everything left this machine (write stall): released as 'unavailable', not failed", async () => {
    const { client, calls } = fakeCloud({ rawPort: 1 });
    const { orch } = makeOrchestrator(client, {
      rawPrint: async () => ({ ok: false as const, reason: "raw print write timed out", failure: { kind: "write_timeout" as const, bytesWritten: 65536, flushed: false } }),
    });
    await orch.processJob(job(1));
    expect(calls.filter((c) => c.fn === "releaseJob").map((c) => c.args[1])).toEqual(["unavailable"]);
    expect(statuses(calls)).toEqual([]);
  });

  const failures: Array<[string, { kind: string; code?: string }, "unavailable" | "unknown" | "FAIL"]> = [
    ["connect timeout", { kind: "connect_timeout" }, "unavailable"],
    ["host unreachable", { kind: "connect_unreachable", code: "EHOSTUNREACH" }, "unavailable"],
    ["write timeout", { kind: "write_timeout" }, "unavailable"],
    ["unknown socket error", { kind: "connect_error", code: "EWEIRD" }, "unknown"],
    ["connection reset mid-write", { kind: "write_error", code: "ECONNRESET" }, "unknown"],
    ["job cannot be built", { kind: "invalid_job" }, "FAIL"],
  ];
  it.each(failures)("decision table, end to end: %s", async (_n, failure, expected) => {
    const { client, calls } = fakeCloud({ rawPort: 1 });
    const { orch } = makeOrchestrator(client, {
      rawPrint: async () => ({ ok: false as const, reason: `raw: ${failure.kind}`, failure }),
    });
    await orch.processJob(job(1));
    if (expected === "FAIL") {
      expect(fns(calls)).not.toContain("releaseJob");
      expect(calls.filter((c) => c.fn === "reportStatus").map((c) => c.args.slice(1, 3))).toEqual([["failed", "raw print: raw: invalid_job"]]);
    } else {
      expect(calls.filter((c) => c.fn === "releaseJob").map((c) => c.args[1])).toEqual([expected]);
      expect(statuses(calls)).toEqual([]);
    }
  });

  it("every byte was sent but the printer keeps the connection open: counts as sent (completed), is not released or failed (a re-send could print twice)", async () => {
    const server = net.createServer({ allowHalfOpen: true }, (s) => {
      sockets.add(s);
      s.on("data", () => {});
      s.on("error", () => {});
    });
    h.printerServers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { client, calls } = fakeCloud({ rawPort: (server.address() as net.AddressInfo).port });
    const { orch } = makeOrchestrator(client, { rawTimeouts: { writeTimeoutMs: 300, connectTimeoutMs: 300, closeGraceMs: 100 } });
    await orch.processJob(job(1));
    expect(fns(calls)).not.toContain("releaseJob");
    expect(calls.find((c) => c.fn === "reportStatus" && c.args[1] === "failed")).toBeUndefined();
    expect(statuses(calls).at(-1)).toBe("completed");
  });

  it("an impossible job (booklet + separate staple) fails immediately with its message and opens no connection", async () => {
    let connections = 0;
    const printer = await startPrinter(() => {
      connections += 1;
    });
    const { client, calls } = fakeCloud({ rawPort: printer.port, finishing: { staple: true, booklet: true, punch: false } });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(fns(calls)).not.toContain("releaseJob");
    const failed = calls.find((c) => c.fn === "reportStatus" && c.args[1] === "failed");
    expect(String(failed?.args[2])).toMatch(/staple/);
    expect(connections).toBe(0);
  });

  it("the stored document is gone (404): permanent, fails right away with the reason", async () => {
    h.fileStatus = 404;
    const printer = await startPrinter();
    const { client, calls } = fakeCloud({ rawPort: printer.port });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(fns(calls)).not.toContain("releaseJob");
    expect(statuses(calls)).toEqual(["failed"]);
  });

  it("the document is not a PDF (an HTML error page): permanent, fails", async () => {
    h.fileBody = Buffer.from("<html>nope</html>");
    const printer = await startPrinter();
    const { client, calls } = fakeCloud({ rawPort: printer.port });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(statuses(calls)).toEqual(["failed"]);
  });

  it("the document server is unreachable (network): transient, so the job waits instead of failing", async () => {
    const printer = await startPrinter();
    const { client, calls } = fakeCloud({ rawPort: printer.port });
    await new Promise((r) => h.fileServer.close(r));
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(calls.filter((c) => c.fn === "releaseJob").map((c) => c.args[1])).toEqual(["unknown"]);
    expect(statuses(calls)).toEqual([]);
    await startFileServer();
  });

  it("the document server answers 503: transient, waits", async () => {
    h.fileStatus = 503;
    const printer = await startPrinter();
    const { client, calls } = fakeCloud({ rawPort: printer.port });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(calls.filter((c) => c.fn === "releaseJob").map((c) => c.args[1])).toEqual(["unknown"]);
  });

  it("the web app already failed the job because its window ran out: the agent reports nothing further", async () => {
    const { client, calls } = fakeCloud({ rawPort: await closedPort(), releaseResult: { outcome: "failed" } });
    const { orch, jobQueue } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(statuses(calls)).toEqual([]);
    expect(jobQueue.getJob("job-1")).toBeUndefined();
  });

  it("older web app without the release endpoint (404): falls back to reporting failed, like before", async () => {
    const { client, calls } = fakeCloud({ rawPort: await closedPort(), releaseResult: new CloudApiError("not found", "not_found", 404) });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(statuses(calls)).toEqual(["failed"]);
  });

  it("release answered 409 (lease already gone / released twice): do nothing more, no failed report", async () => {
    const { client, calls } = fakeCloud({ rawPort: await closedPort(), releaseResult: new CloudApiError("x", "wrong_state", 409) });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(statuses(calls)).toEqual([]);
  });

  it("release cannot reach the web app at all: no report, no crash (the lease expires and the sweep re-queues it)", async () => {
    const { client, calls } = fakeCloud({ rawPort: await closedPort(), releaseResult: new CloudNetworkError("down") });
    const { orch } = makeOrchestrator(client);
    await expect(orch.processJob(job(1))).resolves.toBeDefined();
    expect(statuses(calls)).toEqual([]);
  });
});

describe("raw job, older server that already moved the job to 'downloading'", () => {
  it("reports downloaded and printing before sending (as it always did) and, when the printer is off, fails (cannot be released from there)", async () => {
    const { client, calls } = fakeCloud({ rawPort: await closedPort(), jobStatus: "downloading" });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(statuses(calls)).toEqual(["downloaded", "printing", "failed"]);
    expect(fns(calls)).not.toContain("releaseJob");
  });
  it("success keeps the old chain", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const { client, calls } = fakeCloud({ rawPort: printer.port, jobStatus: "downloading" });
    const { orch } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(statuses(calls)).toEqual(["downloaded", "printing", "submitted_to_spooler", "completed"]);
  });
});

describe("one printer down, many jobs: per-printer cooldown (circuit breaker)", () => {
  it("after one 'unavailable' release the same printer's other jobs are not even claimed until the cooldown passes", async () => {
    let now = 1_000_000;
    const port = await closedPort();
    const { client, calls } = fakeCloud({ rawPort: port });
    const list = [job(1), job(2), job(3)];
    const { orch } = makeOrchestrator(client, { now: () => now }, list);
    expect(await orch.pollClaimableJobs()).toBe(true);
    expect(calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0])).toEqual(["job-1"]);
    expect(calls.filter((c) => c.fn === "releaseJob")).toHaveLength(1);

    // Inside the cooldown: nothing is claimed at all.
    now += 29_000;
    await orch.pollClaimableJobs();
    expect(calls.filter((c) => c.fn === "claimJob")).toHaveLength(1);

    // After the cooldown: exactly one probe again, still the oldest job offered first.
    now += 2_000;
    await orch.pollClaimableJobs();
    expect(calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0])).toEqual(["job-1", "job-1"]);
  });

  it("a different printer's jobs are unaffected by the first printer being down, and order is kept", async () => {
    const down = await closedPort();
    const up = await startPrinter((s) => s.on("end", () => s.end()));
    let calls: Array<{ fn: string; args: unknown[] }> = [];
    const ports: Record<string, number> = { A: down, B: up.port };
    const cloud = fakeCloud({ rawPort: 0 });
    calls = cloud.calls;
    const base = cloud.client as unknown as { getDownloadUrl: (id: string, o?: unknown) => Promise<{ printRequest: { raw: { port: number } } }> };
    const original = base.getDownloadUrl.bind(base);
    base.getDownloadUrl = async (id, o) => {
      const r = await original(id, o);
      r.printRequest.raw.port = id === "job-2" ? ports.B! : ports.A!;
      return r;
    };
    const list = [job(1, "A"), job(2, "B"), job(3, "A"), job(4, "B")];
    const { orch } = makeOrchestrator(cloud.client, {}, list);
    await orch.pollClaimableJobs();
    // job-1 (A) released; job-3 (A) skipped by the breaker; job-2 (B) printed; job-4 (B) claimed too (B's port from the stub: job-4 -> A port, so it is released and B is not blocked by it)
    const claimed = calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0]);
    expect(claimed[0]).toBe("job-1");
    expect(claimed).toContain("job-2");
    expect(claimed).not.toContain("job-3");
  });

  it("a printer that answers again clears the cooldown immediately", async () => {
    let now = 5_000_000;
    const port = await closedPort();
    const { client, calls } = fakeCloud({ rawPort: port });
    const list = [job(1)];
    const { orch } = makeOrchestrator(client, { now: () => now }, list);
    await orch.pollClaimableJobs();
    expect(calls.filter((c) => c.fn === "claimJob")).toHaveLength(1);
    now += 31_000;
    // Printer is back: bind a server on the same port.
    const s2 = net.createServer((sock) => {
      sockets.add(sock);
      sock.on("error", () => {});
      sock.resume(); // a reading printer (without this the data is never consumed and "end" never fires)
      sock.on("end", () => sock.end());
    });
    h.printerServers.push(s2);
    await new Promise<void>((r) => s2.listen(port, "127.0.0.1", r));
    list.length = 0;
    list.push(job(2), job(3));
    await orch.pollClaimableJobs();
    // Both were attempted in the same poll: the first one's success cleared the cooldown, nothing was skipped.
    expect(calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0])).toEqual(["job-1", "job-2", "job-3"]);
    expect(statuses(calls).filter((x) => x === "completed")).toHaveLength(2);
  });
});

describe("fairness: the agent keeps the server's oldest-first order", () => {
  it("processes the list strictly in the order given, one at a time", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const { client, calls } = fakeCloud({ rawPort: printer.port });
    const { orch } = makeOrchestrator(client, {}, [job(1), job(2), job(3), job(4)]);
    await orch.pollClaimableJobs();
    expect(calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0])).toEqual(["job-1", "job-2", "job-3", "job-4"]);
    expect(statuses(calls).filter((s) => s === "completed")).toHaveLength(4);
    // sequential: job-2 is only claimed after job-1 completed
    const order = calls.map((c) => `${c.fn}:${c.args[0]}:${c.args[1] ?? ""}`);
    expect(order.indexOf("claimJob:job-2:")).toBeGreaterThan(order.indexOf("reportStatus:job-1:completed"));
  });
});

describe("restart recovery", () => {
  it("a job left 'claimed' by a crashed agent is released as unknown (not failed) on startup", async () => {
    const { client, calls } = fakeCloud({ rawPort: 1 });
    const { orch, jobQueue } = makeOrchestrator(client);
    jobQueue.upsertJob("job-9", { printerProfileId: "prof1", state: "claimed" });
    await orch.recoverInFlightJobs();
    expect(calls.filter((c) => c.fn === "releaseJob").map((c) => c.args.slice(0, 2))).toEqual([["job-9", "unknown"]]);
    expect(statuses(calls)).toEqual([]);
    expect(jobQueue.getJob("job-9")).toBeUndefined();
  });
  it("a job already past 'claimed' (downloading) cannot be released, so it is reported failed as before", async () => {
    const { client, calls } = fakeCloud({ rawPort: 1 });
    const { orch, jobQueue } = makeOrchestrator(client);
    jobQueue.upsertJob("job-9", { printerProfileId: "prof1", state: "downloading" });
    await orch.recoverInFlightJobs();
    expect(fns(calls)).not.toContain("releaseJob");
    expect(statuses(calls)).toEqual(["failed"]);
  });
});

describe("a clean send whose status reports could not be delivered (must never turn into a second print)", () => {
  const CHAIN = ["downloading", "downloaded", "printing", "submitted_to_spooler", "completed"];

  it("the web app is unreachable right after the send: nothing is released or re-sent, the chain is kept and re-driven on the next poll", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const failReports = { current: new CloudNetworkError("down") as unknown };
    const { client, calls, reported } = fakeCloud({ rawPort: printer.port, failReports });
    const { orch, jobQueue } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(fns(calls)).not.toContain("releaseJob");
    expect(reported).toEqual([]);
    expect(jobQueue.getJob("job-1")?.sentUnreported).toEqual(CHAIN);

    failReports.current = null;
    await orch.pollClaimableJobs(); // empty list: the re-drive happens before anything is claimed
    expect(reported).toEqual(CHAIN.map((x) => `job-1:${x}`));
    expect(jobQueue.getJob("job-1")).toBeUndefined();
    expect(Buffer.concat(printer.received).toString("latin1").split("%PDF-1.4").length - 1).toBe(1); // sent exactly once
    expect(fns(calls).filter((f) => f === "claimJob")).toHaveLength(1);
  });

  it("part of the chain delivered, then the outage: only the rest is re-driven, in order", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const failReports = { current: null as unknown };
    const { client, reported } = fakeCloud({ rawPort: printer.port, failReports });
    let tripped = false;
    const origReport = (client as unknown as { reportStatus: (...a: unknown[]) => Promise<void> }).reportStatus.bind(client);
    (client as unknown as { reportStatus: (...a: unknown[]) => Promise<void> }).reportStatus = async (...a: unknown[]) => {
      if (a[1] === "printing" && !tripped) {
        tripped = true;
        failReports.current = new CloudNetworkError("down");
      }
      return origReport(...a);
    };
    const { orch, jobQueue } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(reported).toEqual(["job-1:downloading", "job-1:downloaded"]);
    expect(jobQueue.getJob("job-1")?.sentUnreported).toEqual(["printing", "submitted_to_spooler", "completed"]);
    failReports.current = null;
    await orch.pollClaimableJobs();
    expect(reported).toEqual(CHAIN.map((x) => `job-1:${x}`));
  });

  it("the web app answers 409 (the job is no longer ours, e.g. the sweep re-queued it): the record is dropped, nothing is retried for ever", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const failReports = { current: new CloudApiError("illegal", "illegal_transition", 409) as unknown };
    const { client, calls } = fakeCloud({ rawPort: printer.port, failReports });
    const { orch, jobQueue } = makeOrchestrator(client);
    await orch.processJob(job(1));
    expect(jobQueue.getJob("job-1")).toBeUndefined();
    const before = calls.filter((c) => c.fn === "reportStatus").length;
    await orch.pollClaimableJobs();
    expect(calls.filter((c) => c.fn === "reportStatus").length).toBe(before);
  });

  it("the agent restarts between the send and the reports: startup re-drives the chain instead of releasing the job to be printed again", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const failReports = { current: new CloudNetworkError("down") as unknown };
    const first = fakeCloud({ rawPort: printer.port, failReports });
    await makeOrchestrator(first.client).orch.processJob(job(1));

    const second = fakeCloud({ rawPort: printer.port });
    const { orch } = makeOrchestrator(second.client); // new process: reloads the job queue from disk
    await orch.recoverInFlightJobs();
    expect(fns(second.calls)).not.toContain("releaseJob");
    expect(second.reported).toEqual(CHAIN.map((x) => `job-1:${x}`));
  });
});

describe("raw host policy (security review F8): the agent only sends to private-LAN printers", () => {
  const policyOn = { checkRawTarget: undefined };

  it.each(["127.0.0.1", "169.254.169.254", "8.8.8.8", "224.0.0.1"])("%s: the job is failed in plain words and nothing is sent or connected to", async (rawHost) => {
    const rawPrint = vi.fn();
    const { client, calls } = fakeCloud({ rawPort: 9100, rawHost });
    const { orch, jobQueue } = makeOrchestrator(client, { ...policyOn, rawPrint });
    await orch.processJob(job(1));
    expect(rawPrint).not.toHaveBeenCalled();
    expect(fns(calls)).not.toContain("releaseJob"); // permanent: it will never be allowed, so it must not wait forever
    const failed = calls.find((c) => c.fn === "reportStatus" && c.args[1] === "failed");
    expect(failed?.args[2]).toMatch(/private network address/i);
    expect(jobQueue.getJob("job-1")?.state).toBe("failed");
  });

  it("a port outside 1-65535 is refused", async () => {
    const rawPrint = vi.fn();
    const { client, calls } = fakeCloud({ rawPort: 70000, rawHost: "192.168.100.168" });
    const { orch } = makeOrchestrator(client, { ...policyOn, rawPrint });
    await orch.processJob(job(1));
    expect(rawPrint).not.toHaveBeenCalled();
    expect(calls.find((c) => c.fn === "reportStatus" && c.args[1] === "failed")?.args[2]).toMatch(/port/i);
  });

  it("the owner's printer 192.168.100.168:9100 is allowed and reaches the sender with the checked address", async () => {
    const rawPrint = vi.fn(async () => ({ ok: true as const, bytesSent: 10 }));
    const { client } = fakeCloud({ rawPort: 9100, rawHost: "192.168.100.168" });
    const { orch } = makeOrchestrator(client, { ...policyOn, rawPrint });
    await orch.processJob(job(1));
    expect(rawPrint).toHaveBeenCalledTimes(1);
    expect((rawPrint.mock.calls[0] as unknown as [{ raw: { host: string; port: number } }])[0].raw).toMatchObject({ host: "192.168.100.168", port: 9100 });
  });

  it("PRINTIO_RAW_ALLOWED_HOSTS narrows it further: another private address is refused", async () => {
    const rawPrint = vi.fn();
    const { client, calls } = fakeCloud({ rawPort: 9100, rawHost: "10.0.0.5" });
    const cfg = { localStoragePath: h.dir, pollIntervalSeconds: 1, maxPollIntervalSeconds: 2, rawAllowedHosts: ["192.168.100.168"] };
    const { orch } = makeOrchestrator(client, { ...policyOn, rawPrint, config: cfg });
    await orch.processJob(job(1));
    expect(rawPrint).not.toHaveBeenCalled();
    expect(calls.find((c) => c.fn === "reportStatus" && c.args[1] === "failed")?.args[2]).toMatch(/PRINTIO_RAW_ALLOWED_HOSTS/);
  });
});

// ---- printer feedback (PRINTIO_PRINTER_FEEDBACK): the real executor against a fake printer replaying the measured behaviour
// (the job connection closes on FIN; later short INFO STATUS connections get the queued messages once the job has ended)
const FB_END = (name: string, pages: number) => `@PJL USTATUS JOB\r\nEND\r\nNAME="${name}"\r\nPAGES=${pages}\r\n\f`;
const FB_INFO = (code: number, text: string) => `@PJL INFO STATUS\r\nCODE=${code}\r\nDISPLAY="${text}"\r\nONLINE=TRUE\r\n\f`;
const fbConfig = (on: boolean) => ({ localStoragePath: h.dir, pollIntervalSeconds: 1, maxPollIntervalSeconds: 2, printerFeedback: on });
const fbTimings = { pollIntervalMs: 40, readMs: 60, capMs: 1200 };
const lastReport = (calls: Array<{ fn: string; args: unknown[] }>) => calls.filter((c) => c.fn === "reportStatus").pop()!;

/** First connection = the job (closed on FIN, silent); every later one answers INFO STATUS with reply(pollIndex, ourJobName). */
async function pollingPrinter(reply: (poll: number, name: string) => string) {
  let conns = 0;
  let polls = 0;
  let received: Buffer[] = [];
  const nameOf = () => /@PJL JOB NAME="([^"]*)"/.exec(Buffer.concat(received).toString("latin1"))?.[1] ?? "";
  const p = await startPrinter((s) => {
    const isJob = conns++ === 0;
    if (isJob) s.on("end", () => s.end());
    else
      s.on("data", (d) => {
        if (!d.toString("latin1").includes("INFO STATUS")) return;
        const out = reply(polls++, nameOf());
        if (out) s.write(out, "latin1");
      });
  });
  received = p.received;
  return { ...p, connections: () => conns, polls: () => polls };
}

describe("printer feedback in the orchestrator", () => {
  it("our JOB END with every page: completed with 'Printer confirmed 2 of 2 pages'; the job name carries the job id token", async () => {
    const printer = await pollingPrinter((i, name) => (i >= 1 ? FB_END(name, 2) : ""));
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 2 });
    const { orch, jobQueue } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: fbTimings });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(statuses(calls).at(-1)).toBe("completed"), { timeout: 6000 });
    expect(statuses(calls)).toEqual(["downloading", "downloaded", "printing", "submitted_to_spooler", "completed"]);
    expect(lastReport(calls).args[2]).toBe("Printer confirmed 2 of 2 pages");
    const sent = Buffer.concat(printer.received).toString("latin1");
    expect(sent).toContain("@PJL USTATUS JOB=ON");
    expect(sent).not.toMatch(/PAGE=|TIMED|VERBOSE/);
    expect(sent).toMatch(/@PJL JOB NAME="[^"]* job1"/); // token = the job id without dashes, first 8 characters
    expect(jobQueue.getJob("job-1")).toBeUndefined();
  });

  it("the printer never answers: falls back to today's behaviour, completed with the unconfirmed wording", async () => {
    const printer = await pollingPrinter(() => "");
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 3 });
    const { orch } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: { ...fbTimings, capMs: 400 } });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(statuses(calls).at(-1)).toBe("completed"), { timeout: 6000 });
    expect(lastReport(calls).args[2]).toBe("Sent to the printer; it did not confirm each page");
    expect(fns(calls)).not.toContain("releaseJob");
  });

  it("the printer finished with fewer pages: reported failed with the honest words, never released, never sent twice", async () => {
    const printer = await pollingPrinter((i, name) => (i === 0 ? FB_END(name, 1) : ""));
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 3 });
    const { orch, jobQueue } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: fbTimings });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(statuses(calls).at(-1)).toBe("failed"), { timeout: 6000 });
    expect(lastReport(calls).args[2]).toBe("[printio:printer-error v1] The printer finished the job but reported only 1 of 3 pages");
    expect(fns(calls)).not.toContain("releaseJob");
    expect(Buffer.concat(printer.received).toString("latin1").match(/@PJL ENTER LANGUAGE/g)).toHaveLength(1);
    expect(jobQueue.getJob("job-1")).toBeUndefined();
  });

  it("attention until the cap: the job is reported failed with the printer's words, never released, never sent twice", async () => {
    const printer = await pollingPrinter(() => FB_INFO(40022, "Paper jam"));
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 3 });
    const { orch, jobQueue } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: { ...fbTimings, capMs: 500 } });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(statuses(calls).at(-1)).toBe("failed"), { timeout: 6000 });
    expect(statuses(calls)).toEqual(["downloading", "downloaded", "printing", "submitted_to_spooler", "failed"]);
    expect(lastReport(calls).args[2]).toBe("[printio:printer-error v1 code=40022] Paper jam");
    expect(fns(calls)).not.toContain("releaseJob");
    expect(Buffer.concat(printer.received).toString("latin1").match(/@PJL ENTER LANGUAGE/g)).toHaveLength(1);
    expect(jobQueue.getJob("job-1")).toBeUndefined();
  });

  it("the flag OFF: no USTATUS lines, the job completes straight away as before", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 2 });
    const { orch } = makeOrchestrator(client, { config: fbConfig(false) });
    await orch.processJob(job(1));
    expect(statuses(calls)).toEqual(["downloading", "downloaded", "printing", "submitted_to_spooler", "completed"]);
    expect(lastReport(calls).args[2]).toBe("sent to printer raw port");
    expect(Buffer.concat(printer.received).toString("latin1")).not.toContain("USTATUS");
  });

  it("the flag ON but an older server sends no expectedPages: nothing changes", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const { client, calls } = fakeCloud({ rawPort: printer.port });
    const { orch } = makeOrchestrator(client, { config: fbConfig(true) });
    await orch.processJob(job(1));
    expect(statuses(calls).at(-1)).toBe("completed");
    expect(Buffer.concat(printer.received).toString("latin1")).not.toContain("USTATUS");
  });

  it("while a job is being confirmed the same printer's next job is sent at once, and each is confirmed in turn by the page counter", async () => {
    // A printer that prints in order: every job adds 3 pages to its counter a moment after it arrives.
    let counter = 1000;
    let jobs = 0;
    const p = await startPrinter((s) => {
      let isJob = false;
      s.on("data", (d) => {
        const t = d.toString("latin1");
        if (t.includes("@PJL JOB NAME")) {
          if (!isJob) jobs++;
          isJob = true;
          return;
        }
        if (!isJob && t.includes("INFO PAGECOUNT")) s.write(`@PJL INFO PAGECOUNT\r\n${counter}\r\n\f`, "latin1");
      });
      s.on("end", () => {
        if (isJob) {
          const n = jobs;
          setTimeout(() => (counter += 3), 150 * n); // job 2 finishes after job 1
        }
        s.end();
      });
    });
    const { client, calls } = fakeCloud({ rawPort: p.port, expectedPages: 3 });
    const { orch } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: { ...fbTimings, capMs: 3000 } }, [job(1), job(2)]);
    await orch.pollClaimableJobs(); // both are claimed and sent in the same poll: no waiting for job-1's last page
    expect(calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0])).toEqual(["job-1", "job-2"]);
    expect(jobs).toBe(2);
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1", "job-2"]), { timeout: 6000 });
    // Each needed its OWN 3 pages: job-2 started counting where job-1 ends (1003), so it was confirmed only at 1006.
    for (const id of ["job-1", "job-2"]) {
      const done = calls.filter((c) => c.fn === "reportStatus" && c.args[0] === id && c.args[1] === "completed").pop()!;
      expect(String(done.args[2])).toContain("Printer confirmed 3 of 3 pages");
    }
  });
});

describe("printer feedback and the job lease", () => {
  it("a lease that is about to expire: no feedback, the old path (a longer hold would let the stale-lease sweep fail the job)", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 2, claim: () => ({ ok: true as const, leaseExpiresAt: new Date(Date.now() + 20_000).toISOString() }) });
    const { orch } = makeOrchestrator(client, { config: fbConfig(true) });
    await orch.processJob(job(1));
    expect(statuses(calls).at(-1)).toBe("completed");
    expect(lastReport(calls).args[2]).toBe("sent to printer raw port");
    expect(Buffer.concat(printer.received).toString("latin1")).not.toContain("USTATUS");
  });
});

// ---- safety net after an unconfirmed raw job (printer-health-gate.ts): incident 2026-11-15, printer "System error" after a job it never confirmed
const READY = { reachable: true, answered: true, online: true, code: 10001, display: "Ready." };
const SYSTEM_ERROR = { reachable: true, answered: true, online: true, code: 63001, display: "System error. Turn the main power switch off and on." };

/** Closes every connection on FIN (like the real printer) and answers INFO STATUS polls with reply(pollIndex, ourJobName). */
async function closingPrinter(reply: (poll: number, name: string) => string) {
  let polls = 0;
  let received: Buffer[] = [];
  const nameOf = () => [...Buffer.concat(received).toString("latin1").matchAll(/@PJL JOB NAME="([^"]*)"/g)].pop()?.[1] ?? "";
  const p = await startPrinter((s) => {
    s.on("end", () => s.end());
    s.on("data", (d) => {
      if (!d.toString("latin1").includes("INFO STATUS")) return;
      const out = reply(polls++, nameOf());
      if (out) s.write(out, "latin1");
    });
  });
  received = p.received;
  return { ...p, jobsReceived: () => Buffer.concat(p.received).toString("latin1").match(/@PJL ENTER LANGUAGE/g)?.length ?? 0 };
}

const completedIds = (calls: Array<{ fn: string; args: unknown[] }>) => calls.filter((c) => c.fn === "reportStatus" && c.args[1] === "completed").map((c) => c.args[0]);
const gateTimings = { retryDelayMs: 0 };

describe("printer health gate after an unconfirmed raw job", () => {
  it("job 1 unconfirmed, the printer reads ready: job 2 is sent normally after exactly one status read", async () => {
    const printer = await closingPrinter(() => "");
    const probe = vi.fn(async () => READY);
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 1 });
    const { orch } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: { ...fbTimings, capMs: 300 }, printerGate: { probe, ...gateTimings } });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1"]), { timeout: 6000 });
    expect(probe).not.toHaveBeenCalled(); // the first job had nothing suspect before it
    await orch.processJob(job(2));
    expect(probe).toHaveBeenCalledTimes(1);
    expect(fns(calls)).not.toContain("releaseJob");
    expect(printer.jobsReceived()).toBe(2);
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1", "job-2"]), { timeout: 6000 });
  });

  it("job 1 unconfirmed, the printer reports an error: job 2 is RELEASED (not sent, not failed); once the status turns ready it is sent exactly once", async () => {
    const printer = await closingPrinter(() => "");
    let status: typeof READY = SYSTEM_ERROR;
    const probe = vi.fn(async () => status);
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 1 });
    const { orch, jobQueue } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: { ...fbTimings, capMs: 300 }, printerGate: { probe, ...gateTimings } });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1"]), { timeout: 6000 });

    const blocked = await orch.processJob(job(2));
    expect(blocked.printerNotAvailable).toBe(true);
    const releases = calls.filter((c) => c.fn === "releaseJob");
    expect(releases.map((c) => c.args.slice(0, 2))).toEqual([["job-2", "unavailable"]]);
    expect(String(releases[0]!.args[2])).toContain("The printer reported a problem and Printio is waiting for it to be fixed (turn the printer off and on at the main switch). Jobs will print when it is ready.");
    expect(printer.jobsReceived()).toBe(1); // nothing was written to the dead printer
    expect(calls.filter((c) => c.fn === "reportStatus" && c.args[0] === "job-2")).toEqual([]);
    expect(jobQueue.getJob("job-2")).toBeUndefined();
    expect(existsSync(path.join(h.dir, "downloads")) ? readdirSync(path.join(h.dir, "downloads")) : []).toEqual([]);

    status = READY; // the printer was power-cycled
    await orch.processJob(job(2));
    expect(printer.jobsReceived()).toBe(2);
    expect(calls.filter((c) => c.fn === "releaseJob")).toHaveLength(1);
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1", "job-2"]), { timeout: 6000 });
  });

  it("through the poll loop: blocked jobs wait out the per-printer cooldown, then the next poll reads ready and prints", async () => {
    let now = Date.now();
    const printer = await closingPrinter(() => "");
    let status: typeof READY = SYSTEM_ERROR;
    const probe = vi.fn(async () => status);
    const list = [job(1)];
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 1 });
    const { orch } = makeOrchestrator(client, { now: () => now, config: fbConfig(true), rawFeedbackTimings: { ...fbTimings, capMs: 300 }, printerGate: { probe, ...gateTimings } }, list);
    await orch.pollClaimableJobs();
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1"]), { timeout: 6000 });
    list.splice(0, list.length, job(2), job(3));
    await orch.pollClaimableJobs(); // job-2 is blocked and released; job-3 (same printer) is left alone by the cooldown
    expect(calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0])).toEqual(["job-1", "job-2"]);
    expect(probe).toHaveBeenCalledTimes(1);
    now += 10_000;
    await orch.pollClaimableJobs(); // still inside the 30 s cooldown: no claim, no status read
    expect(probe).toHaveBeenCalledTimes(1);
    status = READY;
    now += 25_000;
    await orch.pollClaimableJobs();
    expect(probe).toHaveBeenCalledTimes(2);
    // The printer read ready: job-2 is sent, and job-3 right behind it (it no longer waits for job-2's verdict).
    expect(calls.filter((c) => c.fn === "claimJob").map((c) => c.args[0])).toEqual(["job-1", "job-2", "job-2", "job-3"]);
    expect(printer.jobsReceived()).toBe(3); // job-1, job-2 (once, after the release), job-3 - never into the dead printer
    expect(calls.filter((c) => c.fn === "releaseJob")).toHaveLength(1);
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1", "job-2", "job-3"]), { timeout: 6000 });
  });

  it("the status read itself is unusable (it throws): fails open, the job is sent", async () => {
    const printer = await closingPrinter(() => "");
    const probe = vi.fn(async () => {
      throw new Error("probe broke");
    });
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 1 });
    const { orch } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: { ...fbTimings, capMs: 300 }, printerGate: { probe, ...gateTimings } });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1"]), { timeout: 6000 });
    await orch.processJob(job(2));
    expect(probe).toHaveBeenCalledTimes(1);
    expect(fns(calls)).not.toContain("releaseJob");
    expect(printer.jobsReceived()).toBe(2);
  });

  it("job 1 confirmed: zero status reads before job 2", async () => {
    const printer = await closingPrinter((_i, name) => FB_END(name, 1));
    const probe = vi.fn(async () => SYSTEM_ERROR); // would block if it were ever asked
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 1 });
    const { orch } = makeOrchestrator(client, { config: fbConfig(true), rawFeedbackTimings: fbTimings, printerGate: { probe, ...gateTimings } });
    await orch.processJob(job(1));
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1"]), { timeout: 6000 });
    expect(lastReport(calls).args[2]).toBe("Printer confirmed 1 of 1 page");
    await orch.processJob(job(2));
    await vi.waitFor(() => expect(completedIds(calls)).toEqual(["job-1", "job-2"]), { timeout: 6000 });
    expect(probe).not.toHaveBeenCalled();
    expect(printer.jobsReceived()).toBe(2);
  });

  it("feedback OFF: no verdict, nothing is ever marked suspect, no status reads", async () => {
    const printer = await startPrinter((s) => s.on("end", () => s.end()));
    const probe = vi.fn(async () => SYSTEM_ERROR);
    const { client, calls } = fakeCloud({ rawPort: printer.port, expectedPages: 1 });
    const { orch } = makeOrchestrator(client, { config: fbConfig(false), printerGate: { probe, ...gateTimings } });
    await orch.processJob(job(1));
    await orch.processJob(job(2));
    expect(probe).not.toHaveBeenCalled();
    expect(completedIds(calls)).toEqual(["job-1", "job-2"]);
  });
});
