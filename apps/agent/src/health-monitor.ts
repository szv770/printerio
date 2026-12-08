/**
 * Heartbeat loop: reports agent version, discovered printer queues, and this
 * machine's own identifying details on an interval (docs/agent-api.md `POST
 * /api/agents/heartbeat`). Never throws - the cloud being unreachable is an
 * expected, recoverable condition (docs/architecture.md sec 17 /
 * known-limitations.md "an Agent that is offline is invisible, not
 * necessarily broken"), not a crash.
 *
 * The heartbeat is also where the Agent learns it has been paused by an
 * admin - see `isPaused()`. It is sent at start-up and then about every 30 s
 * (orchestrator.ts runOnce; PRINTIO_HEARTBEAT_SECONDS), so that knowledge can
 * be that old: the cloud enforces the pause itself on every claimable/claim
 * request, and a paused Agent heartbeats every cycle so a resume is seen fast.
 */

import type { CloudClient } from "./cloud-client.js";
import type { PrinterManager } from "./printer-manager.js";
import type { Logger } from "./logger.js";
import { AGENT_VERSION } from "./version.js";
import { collectMachineInfo } from "./machine-info.js";
import type { HeartbeatRawPrinter } from "./cloud-client.js";
import { probePrinter } from "./printer-probe.js";
import { readPrinterSupplies, SUPPLIES_BUDGET_MS } from "./printer-supplies-reader.js";
import type { SuppliesSnapshot } from "@printio/shared";
import { isSending } from "./send-activity.js";
import type { RawTargetCheck } from "./raw-host-policy.js";
import { readWebUpdateStatus, type WebUpdateStatus } from "./web-update-status.js";

export interface HealthMonitorOptions {
  /** Asks one printer how it is. Injectable for tests. */
  probe?: typeof probePrinter;
  /** Reads one printer's trays and supplies over SNMP (UDP 161), or null. Injectable for tests. */
  readSupplies?: (host: string) => Promise<SuppliesSnapshot | null>;
  /** The private-network rule every printer address must pass before anything is sent to it. */
  checkTarget?: (target: { host: string; port: number }) => Promise<RawTargetCheck>;
  /** True while a job is being sent (the printer's port may take only one connection). */
  isSending?: () => boolean;
  /** At most one status question per printer per this many milliseconds (default 60 s), so the printer can still go to sleep. */
  probeIntervalMs?: number;
  /** INTERIM: reads the website rebuild status on this PC (web-update-status.ts). Injectable for tests. */
  readWebUpdate?: () => Promise<WebUpdateStatus | null>;
  /** INTERIM: an unchanged website rebuild status is still resent this often (default 10 min), in case a write was lost. */
  webUpdateResendMs?: number;
}

const MAX_PROBED_PRINTERS = 8;
const WEB_UPDATE_READ_TIMEOUT_MS = 2_000;

export interface HealthMonitor {
  /**
   * Returns `true` if the heartbeat reached the cloud successfully this
   * call, `false` if it didn't (network error, 5xx after cloud-client.ts's
   * own retries, etc) - never throws either way. orchestrator.ts's runOnce()
   * uses this to decide whether the cycle counts as a full-cycle failure for
   * outer-loop backoff purposes (see orchestrator.ts computeNextPollDelayMs
   * doc comment); it does not change what this method does on the wire.
   */
  sendHeartbeat(): Promise<boolean>;
  /**
   * Whether the cloud said, in the most recent SUCCESSFUL heartbeat, that an
   * admin has this Agent paused (agents.paused). Deliberately sticky across
   * failed heartbeats: a network blip must not silently un-pause a machine
   * an admin deliberately held. Starts `false`, so a fresh Agent that has
   * never completed a heartbeat behaves exactly as it always has.
   *
   * This is an optimization and an honesty signal, not the enforcement
   * point - the cloud refuses a paused Agent's claims regardless (see
   * HeartbeatResponse.paused).
   */
  isPaused(): boolean;
  /** The poll interval an admin set on the website (from the latest successful heartbeat), or null to use the PC's own setting. */
  adminPollSeconds(): number | null;
}

export function createHealthMonitor(
  cloudClient: CloudClient,
  printerManager: PrinterManager,
  logger: Logger,
  options: HealthMonitorOptions = {},
): HealthMonitor {
  let paused = false;
  let adminPoll: number | null = null;
  // The direct-port printers to ask about: learned from the cloud's last answer, never invented here.
  let printerTargets: Array<{ printerId: string; host: string; port: number }> = [];
  const probe = options.probe ?? probePrinter;
  const readSupplies = options.readSupplies ?? ((host: string) => readPrinterSupplies(host));
  const checkTarget = options.checkTarget ?? (async (t: { host: string; port: number }) => ({ ok: true as const, host: t.host, port: t.port }));
  const sendingNow = options.isSending ?? isSending;
  const probeIntervalMs = options.probeIntervalMs ?? 60_000;
  let lastProbeAt = 0;
  const readWebUpdate = options.readWebUpdate ?? (() => readWebUpdateStatus());
  const webUpdateResendMs = options.webUpdateResendMs ?? 10 * 60_000;
  let webUpdateSent: { key: string; at: number } | null = null;

  /** INTERIM: the website rebuild status to send now, or null when unchanged since the last delivered one. Never throws. */
  async function webUpdateToSend(): Promise<{ status: WebUpdateStatus; key: string } | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const status = await Promise.race([
        readWebUpdate(),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), WEB_UPDATE_READ_TIMEOUT_MS);
        }),
      ]);
      if (!status) return null;
      const key = JSON.stringify(status);
      if (webUpdateSent && webUpdateSent.key === key && Date.now() - webUpdateSent.at < webUpdateResendMs) return null;
      return { status, key };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Trays and supplies for one printer, or null on failure or after the budget. Never throws. */
  async function suppliesWithin(host: string): Promise<SuppliesSnapshot | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        readSupplies(host).catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), SUPPLIES_BUDGET_MS + 500);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Asks each known printer how it is, unless a job is being sent. Never throws. */
  async function askPrinters(): Promise<HeartbeatRawPrinter[]> {
    if (printerTargets.length === 0 || sendingNow()) return [];
    if (probeIntervalMs > 0 && Date.now() - lastProbeAt < probeIntervalMs) return [];
    lastProbeAt = Date.now();
    const reports = await Promise.all(
      printerTargets.slice(0, MAX_PROBED_PRINTERS).map(async (t): Promise<HeartbeatRawPrinter | null> => {
        const allowed = await checkTarget({ host: t.host, port: t.port }).catch(() => ({ ok: false as const, reason: "check failed" }));
        if (!allowed.ok) return null; // not an allowed address: never contacted, nothing reported
        // Trays/supplies are read alongside the status question (separate UDP port, own short budget), so a slow or
        // silent SNMP never adds to the wait; they are attached only when the printer answered on its port.
        const supplies = suppliesWithin(allowed.host);
        let facts: Awaited<ReturnType<typeof probe>>;
        try {
          facts = await probe({ host: allowed.host, port: allowed.port });
        } catch {
          return { printerId: t.printerId, reachable: false, answered: false };
        }
        const snapshot = facts.reachable ? await supplies : null;
        return { printerId: t.printerId, ...facts, ...(snapshot ? { supplies: snapshot } : {}) };
      }),
    );
    return reports.filter((r): r is HeartbeatRawPrinter => r !== null);
  }

  return {
    async sendHeartbeat(): Promise<boolean> {
      const queues = await printerManager.discoverQueues();
      const rawReports = await askPrinters();
      const webUpdate = await webUpdateToSend();
      try {
        const res = await cloudClient.heartbeat(
          AGENT_VERSION,
          queues.map((q) => ({
            windowsQueueName: q.windowsQueueName,
            driverName: q.driverName,
            portName: q.portName,
            status: q.status,
          })),
          collectMachineInfo(),
          rawReports,
          webUpdate?.status,
        );
        if (webUpdate) webUpdateSent = { key: webUpdate.key, at: Date.now() };
        printerTargets = Array.isArray(res.rawPrinters)
          ? res.rawPrinters.filter((t) => t && typeof t.printerId === "string" && typeof t.host === "string" && Number.isInteger(t.port))
          : printerTargets;
        const nowPaused = res.paused === true;
        if (nowPaused !== paused) {
          logger.warn(
            nowPaused
              ? "an administrator has PAUSED this agent - it will stop asking for new print jobs until it is resumed (jobs already in progress finish normally)"
              : "this agent has been resumed by an administrator - it will start asking for new print jobs again",
          );
        }
        paused = nowPaused;
        adminPoll = typeof res.pollIntervalSeconds === "number" && Number.isInteger(res.pollIntervalSeconds) ? res.pollIntervalSeconds : null;
        logger.debug("heartbeat ok", { serverTime: res.serverTime, queueCount: queues.length, paused });
        return true;
      } catch (err) {
        logger.warn("heartbeat failed - will retry next cycle", {
          error: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    },

    isPaused(): boolean {
      return paused;
    },

    adminPollSeconds(): number | null {
      return adminPoll;
    },
  };
}
