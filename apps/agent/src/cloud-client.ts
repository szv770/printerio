/**
 * Typed HTTP client implementing docs/agent-api.md exactly. Uses native
 * `fetch` (Node 20+) - no axios/got dependency needed.
 *
 * - Every request except `register` carries `Authorization: Bearer
 *   <agentId>.<deviceSecret>` (docs/agent-api.md "Authentication").
 * - Network-level failures (DNS, TCP, TLS, timeout - fetch throwing before
 *   any HTTP response exists) are always caught and re-thrown as
 *   `CloudNetworkError`, never a raw `TypeError`/`DOMException` from fetch
 *   itself. HTTP-level errors use the documented `{ error: { code, message
 *   } }` body shape and become `CloudApiError` - except `claim`, whose 409
 *   response is a deliberately different, smaller shape
 *   (`{ ok: false, reason }`) per docs/agent-api.md, handled as data rather
 *   than an error.
 * - Retries with exponential backoff apply only to network errors and 5xx
 *   responses - never to 4xx (a 401/403/404/409 is a decision, not a
 *   transient fault, and retrying it would just repeat the same rejection).
 * - This client never lets a raw fetch-level exception escape uncaught -
 *   every network condition is normalized to one of our typed error
 *   classes before a caller ever sees it. Callers (orchestrator.ts,
 *   health-monitor.ts) still wrap every call in their own try/catch per
 *   docs/architecture.md sec 17; this client's job is to make sure what
 *   they catch is always one of ours.
 */

import type { JobState, RawTarget, SuppliesSnapshot } from "@printio/shared";
import type { Logger } from "./logger.js";
import { redactBearerHeader } from "./logger.js";
import { CloudApiError, CloudNetworkError } from "./errors.js";
import type { WebUpdateStatus } from "./web-update-status.js";

const MAX_RETRIES = 4;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 20_000;

export interface RegisterResponse {
  agentId: string;
  deviceSecret: string;
  organizationId: string;
}

export interface HeartbeatQueue {
  windowsQueueName: string;
  driverName: string;
  portName: string;
  status: string;
}

/** What this Agent reports about the machine it runs on - see machine-info.ts for what is and isn't included, and why. */
export interface HeartbeatMachineInfo {
  hostname: string;
  osVersion: string;
  ipAddresses: string[];
  isGitCheckout: boolean;
}

/** What the printer itself said when asked (apps/agent/src/printer-probe.ts); display only. */
export interface HeartbeatRawPrinter {
  printerId: string;
  reachable: boolean;
  answered: boolean;
  online?: boolean;
  code?: number;
  display?: string;
  /** Paper trays and supplies read over SNMP (printer-supplies-reader.ts); absent when they could not be read. */
  supplies?: SuppliesSnapshot;
}

export interface HeartbeatResponse {
  ok: true;
  serverTime: string;
  /** Seconds between polls chosen by an admin on the website (2-300), or null/absent to use this PC's own setting. */
  pollIntervalSeconds?: number | null;
  /** The direct-port printers this agent should ask about with its next heartbeat. Absent from an older cloud. */
  rawPrinters?: Array<{ printerId: string; host: string; port: number }>;
  /**
   * True while an org_admin has this Agent paused (agents.paused). The Agent
   * honors it by not polling for claimable jobs at all
   * (orchestrator.ts/health-monitor.ts), which saves a pointless round trip
   * and makes the Agent's own log say plainly why it is idle - but this is
   * DEFENSE IN DEPTH ONLY. The pause that actually matters is enforced in the
   * cloud: `/api/agents/jobs/claimable` returns nothing and
   * `/api/agents/jobs/:jobId/claim` refuses with 409 `agent_paused` while it
   * is set, so an older or modified Agent that ignores this field still
   * cannot take work. Absent from an older server's response, in which case
   * it reads as `false` and nothing changes.
   */
  paused?: boolean;
}

export interface ClaimableJob {
  jobId: string;
  printerProfileId: string;
  jobNumber: string;
}

export interface ClaimResponseOk {
  ok: true;
  leaseExpiresAt: string;
  /** Changes when a person presses "Try again" on this job; null = never. Absent from an older website. */
  personRetry?: string | null;
}
export interface ClaimResponseConflict {
  ok: false;
  reason: string;
}
export type ClaimResponse = ClaimResponseOk | ClaimResponseConflict;

export interface DownloadUrlResponse {
  downloadUrl: string;
  expiresInSeconds: number;
  fileName: string;
  /**
   * Which state the web app left the job in: "claimed" when this Agent asked for `keepClaimed` and the server
   * honoured it (the job can still be released back to the queue), "downloading" for an older server that moved
   * it already. Absent = older server = treat as "downloading".
   */
  jobStatus?: "claimed" | "downloading";
  printRequest: {
    jobId: string;
    printerProfileId: string;
    windowsQueueName: string;
    pageCount: number;
    copies: number;
    colorMode: "bw" | "color";
    duplex: boolean;
    paperSize: string;
    finishing: { staple: boolean; booklet: boolean; punch: boolean };
    /** Pages the printer should report finished (printer feedback); absent from older servers. */
    expectedPages?: number;
    /** Per-job override of this Agent's own PRINTIO_PRINT_FIT_MODE default - set by the cloud only for a booklet job (always "noscale"), absent otherwise. See config.ts's PrintFitMode and orchestrator.ts's fallback. */
    fitMode?: "fit" | "shrink" | "noscale";
    /** Present only for output_mode='raw' profiles: send straight to host:port, no Windows queue (windowsQueueName is ""). */
    raw?: RawTarget;
  };
}

export type ReleaseResponse =
  | { ok: true; outcome: "waiting"; tries: number; retryAt: string }
  | { ok: true; outcome: "failed" };

export interface RemoteCommandEnvelope {
  id: string;
  command: string;
  payload: Record<string, unknown>;
}

/** What `conversions/claim` hands out: an id and the Office extension (never a file name or an address). */
export interface ConversionEnvelope {
  conversionId: string;
  ext: string;
}

/** What `server-jobs/claim` hands out: structured params only, never an address (docs/agent-api.md). */
export interface LibraryJobEnvelope {
  jobId: string;
  kind: string;
  params: unknown;
}

export interface CloudClientOptions {
  apiUrl: string;
  agentId?: string;
  deviceSecret?: string;
  logger: Logger;
  fetchImpl?: typeof fetch;
}

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

interface RawResponse {
  status: number;
  json: unknown;
}

export class CloudClient {
  private apiUrl: string;
  private agentId?: string;
  private deviceSecret?: string;
  private logger: Logger;
  private fetchImpl: typeof fetch;

  constructor(options: CloudClientOptions) {
    this.apiUrl = options.apiUrl;
    this.agentId = options.agentId;
    this.deviceSecret = options.deviceSecret;
    this.logger = options.logger;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Consecutive 401/403 answers to the polls (heartbeat, commands, claimable); 0 after any other answer. The orchestrator backs off when this stays high. */
  consecutiveAuthFailures = 0;

  /**
   * One of the three idempotent polls. NOT retried inside the request: the next cycle (60 s or more away) is the
   * retry, and an in-request retry loop against a struggling server multiplies the invocations it is already failing
   * to serve. Also tracks consecutive 401/403 so a revoked agent can slow itself down.
   */
  private async poll<T>(method: string, urlPath: string, body?: unknown): Promise<T> {
    try {
      const res = await this.request<T>(method, urlPath, body, { auth: true, retry: false });
      this.consecutiveAuthFailures = 0;
      return res;
    } catch (err) {
      if (err instanceof CloudApiError && (err.status === 401 || err.status === 403)) this.consecutiveAuthFailures += 1;
      else if (err instanceof CloudApiError) this.consecutiveAuthFailures = 0;
      throw err;
    }
  }

  /** Called after a successful `register()` so subsequent calls are authenticated. */
  setCredentials(agentId: string, deviceSecret: string): void {
    this.agentId = agentId;
    this.deviceSecret = deviceSecret;
  }

  private authHeader(): string | undefined {
    if (!this.agentId || !this.deviceSecret) return undefined;
    return `Bearer ${this.agentId}.${this.deviceSecret}`;
  }

  /**
   * Sends one request with retry/backoff on network errors and 5xx
   * responses, returning the raw status + parsed body for ANY status code
   * (including 4xx) - callers decide what each status means for their
   * endpoint. Never throws for an HTTP error response; only throws
   * `CloudNetworkError` if every retry attempt fails at the network level,
   * or `CloudApiError` (NOT_REGISTERED) if auth was required but no
   * credentials are configured yet.
   */
  private async sendWithRetry(
    method: string,
    urlPath: string,
    body: unknown | undefined,
    opts: { auth: boolean; retry: boolean; timeoutMs?: number },
  ): Promise<RawResponse> {
    const url = `${this.apiUrl}${urlPath}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.auth) {
      const auth = this.authHeader();
      if (!auth) {
        throw new CloudApiError("no credentials configured - run `register` first", "NOT_REGISTERED", 401);
      }
      headers.Authorization = auth;
    }

    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let attempt = 0;

    for (;;) {
      attempt += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await this.fetchImpl(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.status >= 500 && opts.retry && attempt <= MAX_RETRIES) {
          this.logger.warn("cloud API returned 5xx - retrying", {
            urlPath,
            status: res.status,
            attempt,
            authorization: redactBearerHeader(headers.Authorization),
          });
          await this.backoff(attempt);
          continue;
        }

        let json: unknown = {};
        try {
          json = res.status === 204 ? {} : await res.json();
        } catch {
          // Non-JSON body (e.g. a proxy error page) - leave json as {}, callers handle missing fields.
        }
        return { status: res.status, json };
      } catch (err) {
        clearTimeout(timer);
        const isAbort = err instanceof Error && err.name === "AbortError";
        const message = isAbort
          ? `request timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? err.message
            : String(err);

        if (opts.retry && attempt <= MAX_RETRIES) {
          this.logger.warn("network error calling cloud API - retrying", { urlPath, attempt, error: message });
          await this.backoff(attempt);
          continue;
        }
        throw new CloudNetworkError(`network error calling ${urlPath}: ${message}`, err);
      }
    }
  }

  private backoff(attempt: number): Promise<void> {
    const delay = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
    const jitter = Math.floor(Math.random() * 250);
    return new Promise((resolve) => setTimeout(resolve, delay + jitter));
  }

  /** Standard path: 2xx returns `json as T`, anything else throws CloudApiError using the documented `{error:{code,message}}` envelope. */
  private async request<T>(
    method: string,
    urlPath: string,
    body: unknown | undefined,
    opts: { auth: boolean; retry: boolean; timeoutMs?: number },
  ): Promise<T> {
    const { status, json } = await this.sendWithRetry(method, urlPath, body, opts);
    if (status >= 200 && status < 300) return json as T;
    const errBody = (json ?? {}) as ApiErrorBody;
    throw new CloudApiError(
      errBody.error?.message ?? `request failed with status ${status}`,
      errBody.error?.code ?? `HTTP_${status}`,
      status,
    );
  }

  /** POST /api/agents/register - the one call made with no Authorization header. */
  async register(enrollmentCode: string): Promise<RegisterResponse> {
    return this.request<RegisterResponse>(
      "POST",
      "/api/agents/register",
      { enrollmentCode },
      { auth: false, retry: true },
    );
  }

  /**
   * POST /api/agents/heartbeat. `machine` is optional on the wire (the server
   * treats a heartbeat without it exactly as before - see
   * docs/agent-api.md), so this parameter stays optional here too rather
   * than forcing every existing caller/test to supply one.
   */
  async heartbeat(
    version: string,
    queues: HeartbeatQueue[],
    machine?: HeartbeatMachineInfo,
    rawPrinters?: HeartbeatRawPrinter[],
    webUpdate?: WebUpdateStatus | null,
  ): Promise<HeartbeatResponse> {
    return this.poll<HeartbeatResponse>("POST", "/api/agents/heartbeat", {
      version,
      queues,
      ...(machine ? { machine } : {}),
      ...(rawPrinters && rawPrinters.length > 0 ? { rawPrinters } : {}),
      ...(webUpdate ? { webUpdate } : {}),
    });
  }

  /** GET /api/agents/jobs/claimable */
  async getClaimableJobs(): Promise<ClaimableJob[]> {
    const res = await this.poll<{ jobs: ClaimableJob[] }>("GET", "/api/agents/jobs/claimable");
    return res.jobs;
  }

  /**
   * GET /api/agents/jobs/claimable?commands=1: the claimable jobs AND the pending remote commands in one call (what
   * `getClaimableJobs()` plus `getCommands()` return separately). `commands` is `undefined` when the website did not
   * include the field (an older website ignores the flag, or its commands lookup failed): the caller then asks
   * `getCommands()` itself, exactly as before.
   */
  async getClaimableAndCommands(): Promise<{ jobs: ClaimableJob[]; commands: RemoteCommandEnvelope[] | undefined }> {
    const res = await this.poll<{ jobs: ClaimableJob[]; commands?: unknown }>("GET", "/api/agents/jobs/claimable?commands=1");
    return { jobs: res.jobs, commands: Array.isArray(res.commands) ? (res.commands as RemoteCommandEnvelope[]) : undefined };
  }

  /**
   * POST /api/agents/jobs/:jobId/claim - 409 is a normal, expected outcome
   * (another agent/attempt won the atomic claim race - docs/architecture.md
   * sec 13), carrying its own `{ ok:false, reason }` body shape rather than
   * the generic error envelope, and is never retried.
   */
  async claimJob(jobId: string): Promise<ClaimResponse> {
    const { status, json } = await this.sendWithRetry(
      "POST",
      `/api/agents/jobs/${encodeURIComponent(jobId)}/claim`,
      {},
      { auth: true, retry: true },
    );
    if (status === 200) {
      const body = json as Partial<ClaimResponseOk>;
      return { ok: true, leaseExpiresAt: body.leaseExpiresAt ?? new Date().toISOString(), personRetry: body.personRetry };
    }
    if (status === 409) {
      const body = json as Partial<ClaimResponseConflict>;
      return { ok: false, reason: body.reason ?? "conflict" };
    }
    const errBody = (json ?? {}) as ApiErrorBody;
    throw new CloudApiError(
      errBody.error?.message ?? `claim failed with status ${status}`,
      errBody.error?.code ?? `HTTP_${status}`,
      status,
    );
  }

  /** GET /api/agents/jobs/:jobId/download-url */
  async getDownloadUrl(jobId: string, opts: { keepClaimed?: boolean } = {}): Promise<DownloadUrlResponse> {
    return this.request<DownloadUrlResponse>(
      "GET",
      `/api/agents/jobs/${encodeURIComponent(jobId)}/download-url${opts.keepClaimed ? "?keepClaimed=1" : ""}`,
      undefined,
      { auth: true, retry: true },
    );
  }

  /** POST /api/agents/jobs/:jobId/status. `opts` bounds the pre-send reports, which must not hold a print for long. */
  async reportStatus(
    jobId: string,
    status: JobState,
    message?: string,
    metadata?: Record<string, unknown>,
    opts: { retry?: boolean; timeoutMs?: number } = {},
  ): Promise<void> {
    await this.request<{ ok: true }>(
      "POST",
      `/api/agents/jobs/${encodeURIComponent(jobId)}/status`,
      { status, message, metadata },
      { auth: true, retry: true, ...opts },
    );
  }

  /**
   * POST /api/agents/jobs/:jobId/status `{ status: "sending" }` - the last question before the first byte of a
   * direct-port job (which stays `claimed`). Success means it can no longer be cancelled. An older website answers
   * 400 invalid_status.
   */
  async confirmSend(jobId: string, opts: { retry?: boolean; timeoutMs?: number } = {}): Promise<void> {
    await this.request<{ ok: true }>("POST", `/api/agents/jobs/${encodeURIComponent(jobId)}/status`, { status: "sending" }, { auth: true, retry: true, ...opts });
  }

  /**
   * POST /api/agents/jobs/:jobId/release - hand a claimed job back to the queue because the printer could not take
   * it right now (docs/agent-api.md). The web app decides: `waiting` (retry later, with the time) or `failed`
   * (the job has been unprintable for the whole waiting window). Throws CloudApiError: 409 = the job is no longer
   * claimed by us, 404 = an older web app without this endpoint.
   */
  async releaseJob(jobId: string, kind: "unavailable" | "unknown", detail?: string): Promise<ReleaseResponse> {
    return this.request<ReleaseResponse>(
      "POST",
      `/api/agents/jobs/${encodeURIComponent(jobId)}/release`,
      { kind, ...(detail ? { detail: detail.slice(0, 300) } : {}) },
      { auth: true, retry: true },
    );
  }

  /**
   * POST /api/agents/server-jobs/claim - the optional library worker's poll. `null` = 204, nothing to do.
   * Deliberately NOT routed through `poll()`: a 403 here only means "this server is not a library fetcher" and must never
   * count toward `consecutiveAuthFailures`, which slows the print loop down. Never retried inside the request; the worker
   * has its own backoff. Throws CloudApiError (4xx/5xx) or CloudNetworkError.
   */
  async claimLibraryJob(): Promise<LibraryJobEnvelope | null> {
    const { status, json } = await this.sendWithRetry("POST", "/api/agents/server-jobs/claim", undefined, { auth: true, retry: false });
    if (status === 204) return null;
    if (status === 200) {
      const body = (json ?? {}) as Partial<LibraryJobEnvelope>;
      if (typeof body.jobId === "string" && typeof body.kind === "string") return { jobId: body.jobId, kind: body.kind, params: body.params };
      throw new CloudApiError("server-jobs/claim answered 200 without a job", "BAD_RESPONSE", 200);
    }
    const errBody = (json ?? {}) as ApiErrorBody;
    throw new CloudApiError(errBody.error?.message ?? `claim failed with status ${status}`, errBody.error?.code ?? `HTTP_${status}`, status);
  }

  /** POST /api/agents/server-jobs/:jobId/complete with exactly `{ payload }`. Not retried here (a 4xx is a decision; the lease is 120 s). */
  async completeLibraryJob(jobId: string, payload: unknown): Promise<void> {
    await this.request<{ ok: true }>("POST", `/api/agents/server-jobs/${encodeURIComponent(jobId)}/complete`, { payload }, { auth: true, retry: false, timeoutMs: 30_000 });
  }

  /** POST /api/agents/server-jobs/:jobId/fail with `{ error }` (a short plain-English reason; the website shows it to people). */
  async failLibraryJob(jobId: string, error: string): Promise<void> {
    await this.request<{ ok: true }>("POST", `/api/agents/server-jobs/${encodeURIComponent(jobId)}/fail`, { error }, { auth: true, retry: false });
  }

  /**
   * POST /api/agents/conversions/claim - the convert worker's poll: the oldest Office file of THIS agent's school waiting to be
   * made into a PDF, leased to this agent. `null` = 204, nothing to do. Like the library calls it does not feed
   * `consecutiveAuthFailures` and is not retried here (the worker has its own backoff).
   */
  async claimConversion(): Promise<ConversionEnvelope | null> {
    const { status, json } = await this.sendWithRetry("POST", "/api/agents/conversions/claim", undefined, { auth: true, retry: false });
    if (status === 204) return null;
    if (status === 200) {
      const body = (json ?? {}) as Partial<ConversionEnvelope>;
      if (typeof body.conversionId === "string" && typeof body.ext === "string") return { conversionId: body.conversionId, ext: body.ext };
      throw new CloudApiError("conversions/claim answered 200 without a conversion", "BAD_RESPONSE", 200);
    }
    const errBody = (json ?? {}) as ApiErrorBody;
    throw new CloudApiError(errBody.error?.message ?? `claim failed with status ${status}`, errBody.error?.code ?? `HTTP_${status}`, status);
  }

  /** GET /api/agents/conversions/:id/source - the member's file, as bytes (at most `maxBytes`; more is refused). */
  async downloadConversionSource(conversionId: string, maxBytes: number): Promise<Uint8Array> {
    return this.binaryRequest("GET", `/api/agents/conversions/${encodeURIComponent(conversionId)}/source`, undefined, 60_000, maxBytes);
  }

  /** POST /api/agents/conversions/:id/complete with the PDF as the body (application/pdf). */
  async completeConversion(conversionId: string, pdf: Uint8Array): Promise<void> {
    await this.binaryRequest("POST", `/api/agents/conversions/${encodeURIComponent(conversionId)}/complete`, pdf, 120_000, 64 * 1024);
  }

  /** POST /api/agents/conversions/:id/fail with `{ code }` (the website words the message for the member). */
  async failConversion(conversionId: string, code: string): Promise<void> {
    await this.request<{ ok: true }>("POST", `/api/agents/conversions/${encodeURIComponent(conversionId)}/fail`, { code }, { auth: true, retry: false });
  }

  /**
   * One authenticated request with a binary body or answer; the answer is read (at most `maxBytes`) inside the time limit.
   * Throws CloudNetworkError (no answer, or the time ran out), or CloudApiError for any non-2xx or an answer over `maxBytes`.
   */
  private async binaryRequest(
    method: "GET" | "POST",
    urlPath: string,
    body: Uint8Array | undefined,
    timeoutMs: number,
    maxBytes: number,
  ): Promise<Uint8Array> {
    const auth = this.authHeader();
    if (!auth) throw new CloudApiError("no credentials configured - run `register` first", "NOT_REGISTERED", 401);
    const headers: Record<string, string> = { Authorization: auth };
    if (body) headers["Content-Type"] = "application/pdf";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.apiUrl}${urlPath}`, { method, headers, body: body as unknown as RequestInit["body"], signal: controller.signal });
      } catch (err) {
        throw new CloudNetworkError(`network error calling ${urlPath}: ${err instanceof Error ? err.message : String(err)}`, err);
      }
      if (res.status < 200 || res.status >= 300) {
        let errBody: ApiErrorBody = {};
        try {
          errBody = (await res.json()) as ApiErrorBody;
        } catch {
          // not JSON
        }
        throw new CloudApiError(errBody.error?.message ?? `request failed with status ${res.status}`, errBody.error?.code ?? `HTTP_${res.status}`, res.status);
      }
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) throw new CloudApiError("the answer is too large", "TOO_LARGE", 413);
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch (err) {
        throw new CloudNetworkError(`network error reading ${urlPath}: ${err instanceof Error ? err.message : String(err)}`, err);
      }
      if (bytes.length > maxBytes) throw new CloudApiError("the answer is too large", "TOO_LARGE", 413);
      return bytes;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * GET /api/agents/library/daily-missing?from=YYYY-MM-DD&days=N - which of those days have no saved daily study text yet
   * (the library worker's nightly week-ahead fetch). Like the other library calls it is not routed through `poll()`, so a 403
   * (not a library fetcher) never counts toward `consecutiveAuthFailures`, and it is not retried here. Only strings are returned.
   */
  async getMissingDailyDates(from: string, days: number): Promise<string[]> {
    const q = new URLSearchParams({ from, days: String(days) });
    const body = await this.request<{ missing?: unknown }>("GET", `/api/agents/library/daily-missing?${q.toString()}`, undefined, { auth: true, retry: false });
    if (!body || !Array.isArray(body.missing)) throw new CloudApiError("daily-missing answered without a list", "BAD_RESPONSE", 200);
    return body.missing.filter((d): d is string => typeof d === "string");
  }

  /** POST /api/agents/library/daily with exactly `{ date, day }`: one parsed day of daily study text. The website builds the source address itself. */
  async postDailyText(date: string, day: unknown): Promise<void> {
    await this.request<{ ok: true }>("POST", "/api/agents/library/daily", { date, day }, { auth: true, retry: false, timeoutMs: 30_000 });
  }

  /** GET /api/agents/commands */
  async getCommands(): Promise<RemoteCommandEnvelope[]> {
    const res = await this.poll<{ commands: RemoteCommandEnvelope[] }>("GET", "/api/agents/commands");
    return res.commands;
  }

  /** POST /api/agents/commands/:commandId/ack */
  async ackCommand(
    commandId: string,
    status: "completed" | "failed" | "progress",
    result?: Record<string, unknown>,
  ): Promise<void> {
    await this.request<{ ok: true }>(
      "POST",
      `/api/agents/commands/${encodeURIComponent(commandId)}/ack`,
      { status, result },
      { auth: true, retry: true },
    );
  }
}
