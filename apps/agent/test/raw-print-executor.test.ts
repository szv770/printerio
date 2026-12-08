import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildRawJob, canTransition, type JobState } from "@printio/shared";
import {
  RAW_CONNECT_TIMEOUT_MS,
  RAW_SUCCESS_STATUSES,
  RAW_WRITE_TIMEOUT_MS,
  executeRawPrint,
  sendRawBytes,
} from "../src/raw-print-executor.js";

const servers: net.Server[] = [];
const sockets: net.Socket[] = [];
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.destroy());
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(undefined)))));
});

async function listen(onConn: (s: net.Socket) => void) {
  const received: Buffer[] = [];
  let resolveClosed!: () => void;
  const closed = new Promise<void>((r) => (resolveClosed = r));
  const server = net.createServer((sock) => {
    sockets.push(sock);
    sock.on("data", (d) => received.push(d));
    sock.on("close", () => resolveClosed());
    onConn(sock);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as net.AddressInfo).port;
  return { port, received, closed };
}

const pdf = new TextEncoder().encode("%PDF-1.4 fake body");
const raw = (port: number) => ({
  host: "127.0.0.1",
  port,
  staplePosition: "top-left" as const,
  bindingSide: "left" as const,
  jobName: "My Job",
});
const req = { copies: 2, colorMode: "bw" as const, duplex: true, finishing: { staple: true, booklet: false, punch: false } };
// Special paper (cardstock / labels / transparency) is single-sided with no finishing.
const plainOne = { ...req, duplex: false, finishing: { staple: false, booklet: false, punch: false } };

describe("constants", () => {
  it("uses 15s connect and 120s write timeouts", () => {
    expect(RAW_CONNECT_TIMEOUT_MS).toBe(15_000);
    expect(RAW_WRITE_TIMEOUT_MS).toBe(120_000);
  });
});

describe("sendRawBytes", () => {
  it("delivers the exact bytes and resolves after the socket closes", async () => {
    const { port, received, closed } = await listen(() => {});
    const bytes = new Uint8Array([1, 2, 3, 250, 255, 0]);
    await sendRawBytes("127.0.0.1", port, bytes);
    await closed;
    expect(Buffer.concat(received).equals(Buffer.from(bytes))).toBe(true);
  });

  it("rejects when the connection is refused", async () => {
    const { port } = await listen(() => {});
    await new Promise((r) => servers.pop()!.close(() => r(undefined)));
    await expect(sendRawBytes("127.0.0.1", port, new Uint8Array([1]))).rejects.toThrow(/connect|refused/i);
  });

  it("rejects with a timeout when the connect never completes", async () => {
    // 10.255.255.1 is non-routable; if the network fails fast instead, still an error.
    await expect(
      sendRawBytes("10.255.255.1", 9100, new Uint8Array([1]), { connectTimeoutMs: 100 }),
    ).rejects.toThrow(/timed out|connect|unreach|EHOST|ENET/i);
  });

  it("rejects with a timeout when the peer stops reading (write never flushes)", async () => {
    const { port } = await listen((s) => s.pause());
    const big = new Uint8Array(64 * 1024 * 1024);
    await expect(sendRawBytes("127.0.0.1", port, big, { writeTimeoutMs: 200 })).rejects.toThrow(/timed out/i);
  });
});

describe("executeRawPrint", () => {
  it("sends exactly buildRawJob output built from the request options", async () => {
    const { port, received, closed } = await listen(() => {});
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf });
    await closed;
    expect(res.ok).toBe(true);
    const expected = buildRawJob(
      { copies: 2, colorMode: "bw", duplex: true, jobName: "My Job", staple: "top-left", booklet: false, bindingSide: "left" },
      pdf,
    );
    if (!expected.ok) throw new Error("expected ok");
    expect(Buffer.concat(received).equals(Buffer.from(expected.bytes))).toBe(true);
  });

  it("a short-edge double-sided job reaches the printer with BINDING=SHORTEDGE", async () => {
    const { port, received, closed } = await listen(() => {});
    const res = await executeRawPrint({
      raw: { ...raw(port), duplexEdge: "short" as const },
      request: { ...req, finishing: { staple: false, booklet: false, punch: false } },
      pdf,
    });
    await closed;
    expect(res.ok).toBe(true);
    const sent = Buffer.concat(received).toString("latin1");
    expect(sent).toContain("@PJL SET BINDING=SHORTEDGE");
    expect(sent).not.toContain("BINDING=LONGEDGE");
  });

  it("hole punch and two staples (left) reach the printer as the proven settings", async () => {
    const one = { ...req, duplex: false };
    const p = await listen(() => {});
    expect((await executeRawPrint({ raw: { ...raw(p.port), punch: true }, request: { ...one, finishing: { staple: false, booklet: false, punch: true } }, pdf })).ok).toBe(true);
    await p.closed;
    const sentP = Buffer.concat(p.received).toString("latin1");
    expect(sentP).toContain("@PJL SET FINISH=KPUNCH");
    const d = await listen(() => {});
    expect((await executeRawPrint({ raw: { ...raw(d.port), stapleStyle: "dual-left" as const }, request: { ...one, finishing: { staple: true, booklet: false, punch: false } }, pdf })).ok).toBe(true);
    await d.closed;
    const sentD = Buffer.concat(d.received).toString("latin1");
    expect(sentD).toContain("@PJL SET STAPLEOPTION=TWO");
    expect(sentD).toContain("@PJL SET FINISH=STAPLE");
  });

  it("a not-yet-tested finishing combination is refused as invalid_job and nothing is sent", async () => {
    const res = await executeRawPrint({ raw: { ...raw(1), stapleStyle: "dual-left" as const }, request: { ...req, duplex: true, finishing: { staple: true, booklet: false, punch: false } }, pdf });
    expect(res).toMatchObject({ ok: false, failure: { kind: "invalid_job" } });
  });

  it("an 11x17 job reaches the printer with PAPER=LEDGER, and a letter job does not", async () => {
    const ledger = await listen(() => {});
    const res = await executeRawPrint({ raw: { ...raw(ledger.port), paper: "ledger" as const }, request: { ...req, finishing: { staple: false, booklet: true, punch: false } }, pdf });
    await ledger.closed;
    expect(res.ok).toBe(true);
    expect(Buffer.concat(ledger.received).toString("latin1")).toContain("@PJL SET PAPER=LEDGER");
    const letter = await listen(() => {});
    await executeRawPrint({ raw: raw(letter.port), request: req, pdf });
    await letter.closed;
    expect(Buffer.concat(letter.received).toString("latin1")).not.toContain("PAPER=");
  });

  it("a cardstock job reaches the printer with MEDIATYPE=CARDSTOCK (unproven value), and a plain job sends no MEDIATYPE at all", async () => {
    const card = await listen(() => {});
    const res = await executeRawPrint({ raw: { ...raw(card.port), mediaType: "cardstock" as const }, request: plainOne, pdf });
    await card.closed;
    expect(res.ok).toBe(true);
    expect(Buffer.concat(card.received).toString("latin1")).toContain("@PJL SET MEDIATYPE=CARDSTOCK");
    const plain = await listen(() => {});
    await executeRawPrint({ raw: raw(plain.port), request: req, pdf });
    await plain.closed;
    expect(Buffer.concat(plain.received).toString("latin1")).not.toContain("MEDIATYPE");
  });

  it("labels from the bypass, an output tray and colour lines reach the printer (all unproven values)", async () => {
    const lab = await listen(() => {});
    const res = await executeRawPrint({ raw: { ...raw(lab.port), mediaType: "labels" as const, inputTray: "bypass" as const, colorOutput: "mono" as const }, request: plainOne, pdf });
    await lab.closed;
    expect(res.ok).toBe(true);
    const sent = Buffer.concat(lab.received).toString("latin1");
    expect(sent).toContain("@PJL SET MEDIATYPE=LABELS\r\n@PJL SET MEDIASOURCE=BYPASS\r\n@PJL SET RENDERMODE=GRAYSCALE\r\n@PJL SET KCOLORMODE=MONO");
    const out = await listen(() => {});
    await executeRawPrint({ raw: { ...raw(out.port), outputTray: "left" as const }, request: plainOne, pdf });
    await out.closed;
    expect(Buffer.concat(out.received).toString("latin1")).toContain("@PJL SET OUTBIN=KLEFTTRAYFACEUP");
  });

  it("a cardstock booklet is refused as invalid_job and nothing is sent", async () => {
    const res = await executeRawPrint({ raw: { ...raw(1), mediaType: "cardstock" as const }, request: { ...req, finishing: { staple: false, booklet: true, punch: false } }, pdf });
    expect(res).toMatchObject({ ok: false, failure: { kind: "invalid_job" } });
  });

  it("returns ok:false with the reason and opens NO connection when buildRawJob refuses", async () => {
    let connections = 0;
    const { port } = await listen(() => {
      connections += 1;
    });
    // A right-binding booklet is supported now (KFOLD + SHORTEDGE, see pjl.ts), so use an
    // input buildRawJob still refuses: a booklet that also asks for a separate staple.
    const res = await executeRawPrint({
      raw: raw(port),
      request: { ...req, finishing: { staple: true, booklet: true, punch: false } },
      pdf,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/staple/);
    await new Promise((r) => setTimeout(r, 50));
    expect(connections).toBe(0);
  });

  it("returns ok:false (does not throw) when the printer is unreachable", async () => {
    const { port } = await listen(() => {});
    await new Promise((r) => servers.pop()!.close(() => r(undefined)));
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf });
    expect(res.ok).toBe(false);
  });
});

describe("RAW_SUCCESS_STATUSES", () => {
  it("is a legal chain from 'printing' that ends in 'completed' (the cloud rejects skipping a state)", () => {
    let current: JobState = "printing";
    for (const next of RAW_SUCCESS_STATUSES) {
      expect(canTransition(current, next)).toBe(true);
      current = next;
    }
    expect(current).toBe("completed");
  });
});

describe("typed failures (what the orchestrator uses to decide wait vs fail)", () => {
  it("connection refused -> kind connect_refused, code ECONNREFUSED, never a bare string", async () => {
    const { port } = await listen(() => {});
    await new Promise((r) => servers.pop()!.close(() => r(undefined)));
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf });
    expect(res).toMatchObject({ ok: false, failure: { kind: "connect_refused", code: "ECONNREFUSED" } });
  });

  it("peer that stops reading -> write_timeout, with how many bytes left this machine", async () => {
    const { port } = await listen((s) => s.pause());
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf: new Uint8Array(64 * 1024 * 1024), timeouts: { writeTimeoutMs: 200 } });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.failure.kind).toBe("write_timeout");
      expect(typeof res.failure.bytesWritten).toBe("number");
      expect(res.reason).toMatch(/timed out/);
    }
  });

  it("buildRawJob refusing -> invalid_job (permanent) and no connection", async () => {
    const { port } = await listen(() => {});
    const res = await executeRawPrint({ raw: raw(port), request: { ...req, finishing: { staple: true, booklet: true, punch: false } }, pdf });
    expect(res).toMatchObject({ ok: false, failure: { kind: "invalid_job" } });
  });

  it("a document carrying a PJL escape sequence -> invalid_job, nothing is sent", async () => {
    const { port } = await listen(() => {});
    const evil = new TextEncoder().encode("%PDF-1.4\n\x1b%-12345X@PJL SET COPIES=99\n");
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf: evil });
    expect(res).toMatchObject({ ok: false, failure: { kind: "invalid_job" } });
    if (!res.ok) expect(res.reason).toMatch(/printer control codes/);
  });

  it("success carries no failure", async () => {
    const { port, closed } = await listen(() => {});
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf });
    await closed;
    expect(res.ok).toBe(true);
  });
});

describe("RAW_DEFERRED_STATUSES", () => {
  it("is the legal chain from 'claimed' to 'completed' (the job stays claimed while it is being sent so it can still be released)", async () => {
    const { RAW_DEFERRED_STATUSES } = await import("../src/raw-print-executor.js");
    let current: JobState = "claimed";
    for (const next of RAW_DEFERRED_STATUSES) {
      expect(canTransition(current, next), `${current} -> ${next}`).toBe(true);
      current = next;
    }
    expect(current).toBe("completed");
  });
});

describe("write timeout: did everything go out?", () => {
  it("peer that reads it all but never closes -> still a success once everything is flushed (the Kyocera holds the connection until its job ends)", async () => {
    const server = net.createServer({ allowHalfOpen: true }, (s) => {
      sockets.push(s);
      s.on("data", () => {});
      s.on("error", () => {});
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as net.AddressInfo).port;
    const started = Date.now();
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf, timeouts: { writeTimeoutMs: 5_000, closeGraceMs: 200 } });
    expect(res.ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it("peer that resets the connection right after reading everything is still a failure", async () => {
    const server = net.createServer({ allowHalfOpen: true }, (s) => {
      s.on("data", () => {});
      s.on("end", () => s.resetAndDestroy());
      s.on("error", () => {});
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as net.AddressInfo).port;
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf, timeouts: { writeTimeoutMs: 5_000, closeGraceMs: 2_000 } });
    expect(res.ok).toBe(false);
  });

  it("a slow printer that keeps taking bytes is not timed out just because the whole job takes longer than the stall window", async () => {
    const got: Buffer[] = [];
    const server = net.createServer((s) => {
      sockets.push(s);
      s.pause();
      const timer = setInterval(() => {
        const c = s.read(256 * 1024);
        if (c) got.push(c);
      }, 20);
      s.on("end", () => clearInterval(timer));
      s.on("close", () => clearInterval(timer));
      s.on("error", () => {});
      s.resume = s.resume; // keep paused; read() drives it
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as net.AddressInfo).port;
    // Keep the socket pulling data steadily so progress never stalls for the 500ms window.
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf: new Uint8Array(2 * 1024 * 1024), timeouts: { writeTimeoutMs: 500, closeGraceMs: 200 } });
    expect(res.ok).toBe(true);
  });

  it("peer that stops reading a big job -> write_timeout, and 'flushed' says whether the OS took every byte", async () => {
    // Whether 64 MB fits in the loopback buffers is up to the OS (Windows swallows it), so only the shape is asserted here;
    // retry-policy.test.ts covers both values of `flushed`.
    const { port } = await listen((s) => s.pause());
    const res = await executeRawPrint({ raw: raw(port), request: req, pdf: new Uint8Array(64 * 1024 * 1024), timeouts: { writeTimeoutMs: 300 } });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.failure.kind).toBe("write_timeout");
      expect(typeof res.failure.flushed).toBe("boolean");
    }
  });
});
