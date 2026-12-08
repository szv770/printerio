import { describe, expect, it, vi } from "vitest";
import { CloudClient } from "../src/cloud-client.js";
import { createHealthMonitor } from "../src/health-monitor.js";
import { createLogger } from "../src/logger.js";
import { holdSending } from "../src/send-activity.js";

const logger = createLogger({ level: "error" });
const PRINTER = "11111111-1111-4111-8111-111111111111";
const TARGET = { printerId: PRINTER, host: "192.168.100.168", port: 9100 };

function setup(opts: { responses?: Array<Record<string, unknown>>; sending?: boolean; probe?: ReturnType<typeof vi.fn>; check?: ReturnType<typeof vi.fn>; probeIntervalMs?: number; realGuard?: boolean; readSupplies?: ReturnType<typeof vi.fn> } = {}) {
  const bodies: Array<Record<string, unknown>> = [];
  const responses = [...(opts.responses ?? [{ ok: true, serverTime: "t", rawPrinters: [TARGET] }])];
  const fetchImpl = vi.fn(async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")));
    const r = responses.length > 1 ? responses.shift()! : responses[0]!;
    return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
  });
  const client = new CloudClient({ apiUrl: "https://cloud.example", agentId: "agent-1", deviceSecret: "secret", logger, fetchImpl: fetchImpl as unknown as typeof fetch });
  const probe = opts.probe ?? vi.fn(async () => ({ reachable: true, answered: true, online: true, code: 10001, display: "Ready" }));
  const check = opts.check ?? vi.fn(async (t: { host: string; port: number }) => ({ ok: true as const, host: t.host, port: t.port }));
  const monitor = createHealthMonitor(client, { discoverQueues: vi.fn(async () => []), restartSpooler: vi.fn(async () => {}) }, logger, {
    probe,
    readSupplies: (opts.readSupplies ?? vi.fn(async () => null)) as never,
    checkTarget: check,
    ...(opts.realGuard ? {} : { isSending: () => opts.sending === true }),
    probeIntervalMs: opts.probeIntervalMs ?? 0,
  });
  return { monitor, bodies, probe, check };
}

describe("heartbeat: not asking too often", () => {
  it("asks at most once per interval, so the printer is free to sleep (heartbeats come every few seconds)", async () => {
    const { monitor, bodies, probe } = setup({ probeIntervalMs: 60_000 });
    await monitor.sendHeartbeat(); // learns the printers
    await monitor.sendHeartbeat(); // first ask
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(bodies[1]).toHaveProperty("rawPrinters");
    expect(bodies[2]).not.toHaveProperty("rawPrinters");
    expect(bodies[3]).not.toHaveProperty("rawPrinters");
  });
});

describe("heartbeat: asking the direct-port printers how they are", () => {
  it("learns which printers to ask from the first answer, then reports what each says with the next heartbeat", async () => {
    const { monitor, bodies, probe } = setup();
    await monitor.sendHeartbeat();
    expect(bodies[0]).not.toHaveProperty("rawPrinters"); // nothing known yet
    await monitor.sendHeartbeat();
    expect(probe).toHaveBeenCalledWith({ host: "192.168.100.168", port: 9100 });
    expect(bodies[1]!.rawPrinters).toEqual([{ printerId: PRINTER, reachable: true, answered: true, online: true, code: 10001, display: "Ready" }]);
  });

  it("never asks while a job is being sent (the printer's port may take only one connection)", async () => {
    const { monitor, bodies, probe } = setup({ sending: true });
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(probe).not.toHaveBeenCalled();
    expect(bodies[1]).not.toHaveProperty("rawPrinters");
  });

  it("only asks printers on the allowed private network, and a refused address is left out of the report", async () => {
    const check = vi.fn(async () => ({ ok: false as const, reason: "not private" }));
    const { monitor, bodies, probe } = setup({ check });
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(probe).not.toHaveBeenCalled();
    expect(bodies[1]).not.toHaveProperty("rawPrinters");
  });

  it("a probe that fails is reported as unreachable and never breaks the heartbeat", async () => {
    const probe = vi.fn(async () => {
      throw new Error("boom");
    });
    const { monitor, bodies } = setup({ probe });
    await monitor.sendHeartbeat();
    expect(await monitor.sendHeartbeat()).toBe(true);
    expect(bodies[1]!.rawPrinters).toEqual([{ printerId: PRINTER, reachable: false, answered: false }]);
  });

  it("ignores a malformed printer list from the cloud, and an older cloud that sends none", async () => {
    const { monitor, bodies, probe } = setup({ responses: [{ ok: true, serverTime: "t", rawPrinters: [{ host: 5 }, "x", null] }] });
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(probe).not.toHaveBeenCalled();
    const older = setup({ responses: [{ ok: true, serverTime: "t" }] });
    await older.monitor.sendHeartbeat();
    await older.monitor.sendHeartbeat();
    expect(older.probe).not.toHaveBeenCalled();
    expect(bodies).toHaveLength(2);
  });
});

describe("heartbeat: the status probe stays off the printer while a job is being confirmed (printer feedback)", () => {
  it("is skipped from the moment the job is sent until the verdict releases the hold, then asks again", async () => {
    const { monitor, probe } = setup({ realGuard: true });
    await monitor.sendHeartbeat(); // learns the printers
    const release = holdSending();
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(probe).not.toHaveBeenCalled();
    release();
    await monitor.sendHeartbeat();
    expect(probe).toHaveBeenCalledTimes(1);
  });
});

describe("heartbeat: paper trays and supplies (SNMP)", () => {
  const SNAP = { trays: [{ key: "1", printerName: "Cassette 1", level: "empty", percent: 0, mediaName: "Letter" }], supplies: [{ key: "1", name: "Black Toner", level: "low", percent: 10 }] };

  it("attaches what the reader returns, read from the same allowed host", async () => {
    const readSupplies = vi.fn(async () => SNAP);
    const { monitor, bodies } = setup({ readSupplies });
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(readSupplies).toHaveBeenCalledWith("192.168.100.168");
    expect(bodies[1]!.rawPrinters).toEqual([{ printerId: PRINTER, reachable: true, answered: true, online: true, code: 10001, display: "Ready", supplies: SNAP }]);
  });

  it("omits supplies when the reader returns null or throws, and the status is still reported", async () => {
    for (const readSupplies of [vi.fn(async () => null), vi.fn(async () => { throw new Error("udp"); })]) {
      const { monitor, bodies } = setup({ readSupplies });
      await monitor.sendHeartbeat();
      expect(await monitor.sendHeartbeat()).toBe(true);
      expect(bodies[1]!.rawPrinters).toEqual([{ printerId: PRINTER, reachable: true, answered: true, online: true, code: 10001, display: "Ready" }]);
    }
  });

  it("does not attach supplies for a printer that did not answer on its port", async () => {
    const probe = vi.fn(async () => ({ reachable: false, answered: false }));
    const { monitor, bodies } = setup({ probe, readSupplies: vi.fn(async () => SNAP) });
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(bodies[1]!.rawPrinters).toEqual([{ printerId: PRINTER, reachable: false, answered: false }]);
  });

  it("never asks a refused address over SNMP either", async () => {
    const readSupplies = vi.fn(async () => SNAP);
    const { monitor } = setup({ readSupplies, check: vi.fn(async () => ({ ok: false as const, reason: "no" })) });
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(readSupplies).not.toHaveBeenCalled();
  });
});
