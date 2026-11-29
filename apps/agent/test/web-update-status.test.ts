import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CloudClient } from "../src/cloud-client.js";
import { createHealthMonitor } from "../src/health-monitor.js";
import { createLogger } from "../src/logger.js";
import { parseWebUpdateStatus, readWebUpdateStatus, webUpdateStatusPath, type WebUpdateStatus } from "../src/web-update-status.js";

const BOM = "\uFEFF";
// What Windows PowerShell 5.1's ConvertTo-Json + Set-Content -Encoding UTF8 writes (BOM, CRLF, local time without zone).
const PS_FILE = `${BOM}{\r\n    "state":  "done",\r\n    "message":  "The website was updated (now running .next-blue). The previous build (.next) is kept in case it is needed.",\r\n    "at":  "2026-11-29T10:15:00"\r\n}\r\n`;

describe("parseWebUpdateStatus", () => {
  it("reads the file update-web.ps1 writes, byte-order mark included, taking the zone-less time as this PC's local time", () => {
    expect(parseWebUpdateStatus(PS_FILE)).toEqual({
      state: "done",
      message: "The website was updated (now running .next-blue). The previous build (.next) is kept in case it is needed.",
      at: new Date(2026, 10, 29, 10, 15, 0).toISOString(),
    });
  });

  it("returns null for anything that is not the expected shape (half-written file, unknown state, not JSON)", () => {
    for (const bad of ["", "{", '{"state":', "null", "[]", '"done"', '{"state":"exploded","message":"x"}', '{"message":"x"}']) {
      expect(parseWebUpdateStatus(bad)).toBeNull();
    }
  });

  it("keeps a usable state even when the message or time is odd", () => {
    expect(parseWebUpdateStatus('{"state":"building","at":"garbage"}')).toEqual({ state: "building", message: "", at: null });
    expect(parseWebUpdateStatus(JSON.stringify({ state: "failed", message: "x".repeat(2000) }))!.message).toHaveLength(500);
  });
});

describe("readWebUpdateStatus", () => {
  it("looks where update-web.ps1 writes", () => {
    expect(webUpdateStatusPath({ ProgramData: "D:\\PD" })).toBe("D:\\PD\\Printio\\WebUpdate\\status.json");
    expect(webUpdateStatusPath({})).toBe("C:\\ProgramData\\Printio\\WebUpdate\\status.json");
  });

  it("does nothing off Windows (the website is only rebuilt by the Windows task)", async () => {
    const read = vi.fn();
    expect(await readWebUpdateStatus({ platform: "linux", read })).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("a missing file (no rebuild ever ran) or a denied read is null, never an error", async () => {
    const fail = (code: string) => async () => {
      throw Object.assign(new Error(code), { code });
    };
    expect(await readWebUpdateStatus({ platform: "win32", read: fail("ENOENT") })).toBeNull();
    expect(await readWebUpdateStatus({ platform: "win32", read: fail("EACCES") })).toBeNull();
    expect(await readWebUpdateStatus({ platform: "win32", read: fail("EBUSY") })).toBeNull();
  });

  it("ignores an oversized file", async () => {
    expect(await readWebUpdateStatus({ platform: "win32", read: async () => Buffer.alloc(20_000, 0x20) })).toBeNull();
  });

  it("reads a real file from disk", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "webupdate-"));
    const file = path.join(dir, "status.json");
    writeFileSync(file, PS_FILE, "utf8");
    expect(await readWebUpdateStatus({ platform: "win32", filePath: file })).toMatchObject({ state: "done" });
    expect(await readWebUpdateStatus({ platform: "win32", filePath: path.join(dir, "missing.json") })).toBeNull();
  });
});

describe("heartbeat carries the website rebuild status (INTERIM)", () => {
  const logger = createLogger({ level: "error" });
  const DONE: WebUpdateStatus = { state: "done", message: "Updated.", at: "2026-11-29T10:15:00.000Z" };

  function setup(read: () => Promise<WebUpdateStatus | null>, opts: { failFirst?: boolean; resendMs?: number } = {}) {
    const bodies: Array<Record<string, unknown>> = [];
    let calls = 0;
    const fetchImpl = vi.fn(async (_u: unknown, init?: RequestInit) => {
      calls++;
      bodies.push(JSON.parse(String(init?.body ?? "{}")));
      if (opts.failFirst && calls === 1) return new Response("{}", { status: 400 });
      return new Response(JSON.stringify({ ok: true, serverTime: "t" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const client = new CloudClient({ apiUrl: "https://cloud.example", agentId: "agent-1", deviceSecret: "secret", logger, fetchImpl: fetchImpl as unknown as typeof fetch });
    const monitor = createHealthMonitor(client, { discoverQueues: vi.fn(async () => []), restartSpooler: vi.fn(async () => {}) }, logger, {
      readWebUpdate: read,
      ...(opts.resendMs !== undefined ? { webUpdateResendMs: opts.resendMs } : {}),
    });
    return { monitor, bodies };
  }

  it("sends it once, not again while unchanged, and again when it changes", async () => {
    let status: WebUpdateStatus = { ...DONE, state: "building" };
    const { monitor, bodies } = setup(async () => status);
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    status = DONE;
    await monitor.sendHeartbeat();
    expect(bodies[0]!.webUpdate).toEqual({ ...DONE, state: "building" });
    expect(bodies[1]).not.toHaveProperty("webUpdate");
    expect(bodies[2]!.webUpdate).toEqual(DONE);
  });

  it("resends an unchanged status after the resend interval", async () => {
    const { monitor, bodies } = setup(async () => DONE, { resendMs: 0 });
    await monitor.sendHeartbeat();
    await monitor.sendHeartbeat();
    expect(bodies[1]!.webUpdate).toEqual(DONE);
  });

  it("resends after a heartbeat that did not get through", async () => {
    const { monitor, bodies } = setup(async () => DONE, { failFirst: true });
    expect(await monitor.sendHeartbeat()).toBe(false);
    expect(await monitor.sendHeartbeat()).toBe(true);
    expect(bodies.at(-1)!.webUpdate).toEqual(DONE);
  });

  it("no file: the heartbeat is exactly as before", async () => {
    const { monitor, bodies } = setup(async () => null);
    expect(await monitor.sendHeartbeat()).toBe(true);
    expect(bodies[0]).not.toHaveProperty("webUpdate");
  });

  it("a read that throws or hangs never stops the heartbeat", async () => {
    const throwing = setup(async () => {
      throw new Error("boom");
    });
    expect(await throwing.monitor.sendHeartbeat()).toBe(true);
    expect(throwing.bodies[0]).not.toHaveProperty("webUpdate");

    vi.useFakeTimers();
    try {
      const hanging = setup(() => new Promise<never>(() => {}));
      const sent = hanging.monitor.sendHeartbeat();
      await vi.advanceTimersByTimeAsync(2_500);
      expect(await sent).toBe(true);
      expect(hanging.bodies[0]).not.toHaveProperty("webUpdate");
    } finally {
      vi.useRealTimers();
    }
  });
});
