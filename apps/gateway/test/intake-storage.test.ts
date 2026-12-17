import { describe, expect, it, vi } from "vitest";
import { createWebIntakeStorage, IntakeRefusedError } from "../src/storage.js";

const DEVICE = "11111111-1111-4111-8111-111111111111";
const PDF = Buffer.from("%PDF-1.7 test");

function storageAnswering(status: number, body: unknown) {
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
  );
  const storage = createWebIntakeStorage({ baseUrl: "https://web.test/", secret: "s".repeat(40), fetchImpl: fetchImpl as unknown as typeof fetch });
  return { storage, fetchImpl };
}

describe("createWebIntakeStorage", () => {
  it("PUTs the bytes with the bearer secret and returns the path the web app chose", async () => {
    const path = `gateway-intake/${DEVICE}/66666666-6666-4666-8666-666666666666.pdf`;
    const { storage, fetchImpl } = storageAnswering(201, { storagePath: path });
    await expect(storage.upload(DEVICE, PDF)).resolves.toBe(path);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(`https://web.test/api/gateway/intake?deviceId=${DEVICE}`);
    expect(init?.method).toBe("PUT");
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${"s".repeat(40)}`);
    expect(init?.redirect).toBe("error");
    expect(Buffer.from(init?.body as Uint8Array).equals(PDF)).toBe(true);
  });

  it("refuses a path outside this device's intake folder", async () => {
    const { storage } = storageAnswering(201, { storagePath: "gateway-intake/22222222-2222-4222-8222-222222222222/x.pdf" });
    await expect(storage.upload(DEVICE, PDF)).rejects.toThrow(/unexpected path/);
  });

  it("turns 422 / 413 into permanent refusals", async () => {
    await expect(storageAnswering(422, { error: "bad_pdf", message: "nope" }).storage.upload(DEVICE, PDF)).rejects.toMatchObject({ reason: "bad_pdf" });
    const err = await storageAnswering(413, { error: "too_large" }).storage.upload(DEVICE, PDF).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IntakeRefusedError);
    expect((err as IntakeRefusedError).reason).toBe("too_large");
  });

  it("a web app without the intake route (older) is a temporary failure with a clear warning", async () => {
    const onWarn = vi.fn();
    const fetchImpl = vi.fn(async () => new Response("<html>404</html>", { status: 404 }));
    const storage = createWebIntakeStorage({ baseUrl: "https://web.test", secret: "s".repeat(40), fetchImpl: fetchImpl as unknown as typeof fetch, onWarn });
    const err = await storage.upload(DEVICE, PDF).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(IntakeRefusedError);
    expect(String(err)).toMatch(/older than this gateway/);
    expect(onWarn).toHaveBeenCalledWith(expect.stringMatching(/Update server/));
  });

  it("5xx and network errors are temporary (plain Error, not a refusal)", async () => {
    const err = await storageAnswering(507, { error: "disk_full" }).storage.upload(DEVICE, PDF).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(IntakeRefusedError);
    const down = createWebIntakeStorage({ baseUrl: "https://web.test", secret: "s".repeat(40), fetchImpl: (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch });
    await expect(down.upload(DEVICE, PDF)).rejects.toThrow(/unreachable/);
  });
});
