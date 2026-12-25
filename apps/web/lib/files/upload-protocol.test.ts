import { describe, expect, it, vi } from "vitest";
import { percent, uploadInChunks, type UploadProgress } from "./upload-protocol";

const file = new Blob([new Uint8Array(25)]);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * A fake upload route: keeps the received offset like app/api/uploads/[token] does. `script` can replace the answer to the
 * n-th PUT (0-based) - a thrown error is a dropped connection. `startAt`: bytes the server already has.
 */
function fakeServer(script: Record<number, (offset: number, size: number) => Response | "drop" | "land-then-drop"> = {}, startAt = 0) {
  let offset = startAt;
  let puts = 0;
  const calls: { method: string; offset?: number }[] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "GET") {
      calls.push({ method: "GET" });
      return json(200, { offset });
    }
    const at = Number((init?.headers as Record<string, string>)["upload-offset"]);
    const size = (init?.body as Blob).size;
    calls.push({ method: "PUT", offset: at });
    const scripted = script[puts++]?.(at, size);
    if (scripted === "drop") throw new TypeError("Failed to fetch");
    if (scripted === "land-then-drop") {
      offset = at + size; // the chunk arrived, but the answer was lost
      throw new TypeError("Failed to fetch");
    }
    if (scripted) return scripted;
    if (at !== offset) return json(409, { offset });
    offset = at + size;
    return json(200, { offset, done: offset === file.size });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls, offset: () => offset };
}

const noWait = vi.fn(async (_ms: number) => {});

describe("uploadInChunks", () => {
  it("sends the file in chunks, in order, reporting progress up to 100%", async () => {
    const server = fakeServer();
    const seen: UploadProgress[] = [];
    const r = await uploadInChunks("tok", file, { fetch: server.fetch, wait: noWait, chunkBytes: 10, onProgress: (p) => seen.push(p) });
    expect(r).toEqual({ ok: true });
    expect(server.calls).toEqual([
      { method: "PUT", offset: 0 },
      { method: "PUT", offset: 10 },
      { method: "PUT", offset: 20 },
    ]);
    expect(seen.map(percent)).toEqual([0, 40, 80, 100]);
    expect(seen.every((p) => !p.resuming)).toBe(true);
  });

  it("after a dropped connection asks the server how much arrived and resumes from there", async () => {
    const server = fakeServer({ 1: () => "land-then-drop" });
    const seen: UploadProgress[] = [];
    const r = await uploadInChunks("tok", file, { fetch: server.fetch, wait: noWait, chunkBytes: 10, onProgress: (p) => seen.push(p) });
    expect(r).toEqual({ ok: true });
    // The second chunk landed before the drop, so it is not sent again: the next PUT starts at 20.
    expect(server.calls).toEqual([
      { method: "PUT", offset: 0 },
      { method: "PUT", offset: 10 },
      { method: "GET" },
      { method: "PUT", offset: 20 },
    ]);
    expect(seen.some((p) => p.resuming)).toBe(true);
    expect(seen.at(-1)).toEqual({ sent: 25, total: 25, resuming: false });
  });

  it("on a 409 offset mismatch carries on from the server's offset", async () => {
    // The server already has the first 10 bytes (an earlier attempt landed), so the first PUT at 0 is answered 409.
    const server = fakeServer({}, 10);
    const r = await uploadInChunks("tok", file, { fetch: server.fetch, wait: noWait, chunkBytes: 10 });
    expect(r).toEqual({ ok: true });
    expect(server.calls.map((c) => c.offset)).toEqual([0, 10, 20]);
  });

  it("stops at once on an expired slot (404) or a full disk (507), saying which", async () => {
    const noWait = vi.fn(async (_ms: number) => {});
    const expired = fakeServer({ 1: () => json(404, { error: "expired" }) });
    expect(await uploadInChunks("tok", file, { fetch: expired.fetch, wait: noWait, chunkBytes: 10 })).toEqual({ ok: false, kind: "expired", sent: 10, total: 25, why: "error 404 expired" });
    const full = fakeServer({ 0: () => json(507, { error: "disk_full" }) });
    expect(await uploadInChunks("tok", file, { fetch: full.fetch, wait: noWait, chunkBytes: 10 })).toEqual({ ok: false, kind: "disk_full", sent: 0, total: 25, why: "error 507 disk_full" });
    expect(noWait).not.toHaveBeenCalled();
  });

  it("gives up after the last retry and reports how much got through", async () => {
    const drops: Record<number, () => "drop"> = {};
    for (let i = 1; i < 50; i++) drops[i] = () => "drop";
    const server = fakeServer(drops);
    const wait = vi.fn(async (_ms: number) => {});
    const r = await uploadInChunks("tok", file, { fetch: server.fetch, wait, chunkBytes: 10 });
    expect(r).toEqual({ ok: false, kind: "network", sent: 10, total: 25, why: "no answer" });
    expect(wait).toHaveBeenCalledTimes(7);
    // Waits grow, so a flaky connection gets time to come back.
    const delays = wait.mock.calls.map((c) => c[0]);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
  });

  /** A server behind something that only lets through what `allow` says. */
  function filtered(size: number, allow: (method: string, bytes: number) => boolean | number) {
    let offset = 0;
    const sent: { method: string; bytes: number; ok: boolean }[] = [];
    const asked: string[] = [];
    const doFetch = async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "GET") {
        asked.push(String(url));
        return json(200, { offset });
      }
      const bytes = (init!.body as Blob).size;
      const verdict = allow(init!.method!, bytes);
      sent.push({ method: init!.method!, bytes, ok: verdict === true });
      if (typeof verdict === "number") return new Response("blocked", { status: verdict });
      if (!verdict) throw new TypeError("Failed to fetch");
      offset += bytes;
      return json(200, { offset, done: offset === size });
    };
    return { fetch: doFetch as unknown as typeof globalThis.fetch, sent, asked };
  }
  const MB = 1024 * 1024;
  const big = new Blob([new Uint8Array(5 * MB)]);

  it("gets through a connection that drops every big piece, by sending smaller ones", async () => {
    const s = filtered(big.size, (_m, bytes) => bytes <= 300 * 1024);
    expect(await uploadInChunks("tok", big, { fetch: s.fetch, wait: noWait })).toEqual({ ok: true });
    expect(s.sent[0]).toEqual({ method: "PUT", bytes: MB, ok: false });
    expect(s.asked[0]).toContain("why=no+answer");
  });

  it("switches to POST when PUT is blocked, whether by a dropped connection or a 403 page", async () => {
    for (const blocked of [false, 403]) {
      const s = filtered(big.size, (m) => (m === "POST" ? true : blocked));
      expect(await uploadInChunks("tok", big, { fetch: s.fetch, wait: noWait })).toEqual({ ok: true });
      expect(s.sent.filter((c) => !c.ok)).toHaveLength(1);
    }
  });

  it("sends bigger pieces while they go through quickly, never over 8 MB", async () => {
    const file40 = new Blob([new Uint8Array(40 * MB)]);
    const s = filtered(file40.size, () => true);
    expect(await uploadInChunks("tok", file40, { fetch: s.fetch, wait: noWait, now: () => 0 })).toEqual({ ok: true });
    expect(s.sent.map((c) => c.bytes / MB)).toEqual([1, 2, 4, 8, 8, 8, 8, 1]);
  });
});
