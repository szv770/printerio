import { describe, expect, it, vi } from "vitest";
import { CloudApiError } from "../src/errors.js";
import type { Logger } from "../src/logger.js";
import { AFTER_JOB_MS, createConvertWorker, IDLE_MS, REFUSED_MS, type ConvertCloud } from "../src/convert-worker.js";
import { parseConvertWorkerFlag } from "../src/config.js";

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function cloud(over: Partial<ConvertCloud> = {}): ConvertCloud & { [k: string]: ReturnType<typeof vi.fn> } {
  return {
    claimConversion: vi.fn(async () => ({ conversionId: "c1", ext: "docx" })),
    downloadConversionSource: vi.fn(async () => new Uint8Array([0x50, 0x4b, 3, 4])),
    completeConversion: vi.fn(async () => {}),
    failConversion: vi.fn(async () => {}),
    ...over,
  } as never;
}

describe("convert worker", () => {
  it("claims, downloads, converts and sends the PDF back", async () => {
    const c = cloud();
    const pdf = new TextEncoder().encode("%PDF-1.7");
    const w = createConvertWorker({ cloud: c, logger, convert: async () => ({ ok: true, pdf }) });
    expect(await w.tick()).toBe(AFTER_JOB_MS);
    expect(c.completeConversion).toHaveBeenCalledWith("c1", pdf);
    expect(c.failConversion).not.toHaveBeenCalled();
  });

  it("LibreOffice missing: answers not_installed at once (the member gets the plain message)", async () => {
    const c = cloud();
    const w = createConvertWorker({ cloud: c, logger, convert: async () => ({ ok: false, code: "not_installed" }) });
    await w.tick();
    expect(c.failConversion).toHaveBeenCalledWith("c1", "not_installed");
  });

  it("an extension outside the list is refused without downloading", async () => {
    const c = cloud({ claimConversion: vi.fn(async () => ({ conversionId: "c2", ext: "exe" })) });
    const w = createConvertWorker({ cloud: c, logger, convert: async () => ({ ok: false, code: "failed" }) });
    await w.tick();
    expect(c.downloadConversionSource).not.toHaveBeenCalled();
    expect(c.failConversion).toHaveBeenCalledWith("c2", "not_office");
  });

  it("nothing waiting: looks again after the idle interval; an old website (404) is asked rarely", async () => {
    expect(await createConvertWorker({ cloud: cloud({ claimConversion: vi.fn(async () => null) }), logger }).tick()).toBe(IDLE_MS);
    const old = cloud({ claimConversion: vi.fn(async () => Promise.reject(new CloudApiError("nope", "HTTP_404", 404))) });
    expect(await createConvertWorker({ cloud: old, logger }).tick()).toBe(REFUSED_MS);
  });

  it("is on unless switched off with 0 or false", () => {
    expect(parseConvertWorkerFlag(undefined)).toBe(true);
    expect(parseConvertWorkerFlag(" FALSE ")).toBe(false);
    expect(parseConvertWorkerFlag("0")).toBe(false);
    expect(parseConvertWorkerFlag("yes")).toBe(true);
  });
});
