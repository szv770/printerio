import { describe, expect, it, vi } from "vitest";
import { OFFICE_NOT_INSTALLED_MESSAGE } from "./file-kind";
import { officeFileToPdf, type OfficeDeps } from "./client";

const docx = new File([new Uint8Array([0x50, 0x4b, 3, 4])], "Essay.docx");

function deps(statuses: Awaited<ReturnType<OfficeDeps["status"]>>[], over: Partial<OfficeDeps> = {}): OfficeDeps {
  let i = 0;
  return {
    getSlot: vi.fn(async () => ({ ok: true as const, path: "gateway-intake/u/x.docx", token: "t" })),
    upload: vi.fn(async () => ({ ok: true as const })),
    start: vi.fn(async () => ({ ok: true as const, id: "c1" })),
    status: vi.fn(async () => statuses[Math.min(i++, statuses.length - 1)]!),
    wait: async () => {},
    fetchPdf: async () => new Blob(["%PDF-1.7"], { type: "application/pdf" }),
    ...over,
  };
}

describe("officeFileToPdf", () => {
  it("uploads, waits for the print agent and hands back the PDF (and its staged path, so Print does not upload it again)", async () => {
    const d = deps([{ status: "pending" }, { status: "done", url: "https://x/y", path: "gateway-intake/u/c1.pdf" }]);
    const r = await officeFileToPdf(docx, d);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.file.name).toBe("Essay.pdf");
      expect(r.stagedPath).toBe("gateway-intake/u/c1.pdf");
    }
    expect(d.getSlot).toHaveBeenCalledWith("docx", docx.size);
    expect(d.start).toHaveBeenCalledWith("gateway-intake/u/x.docx", "docx");
  });

  it("converter not installed on the print server: the plain message", async () => {
    const r = await officeFileToPdf(docx, deps([{ status: "failed", message: OFFICE_NOT_INSTALLED_MESSAGE }]));
    expect(r).toEqual({ ok: false, reason: OFFICE_NOT_INSTALLED_MESSAGE });
  });

  it("the website refusing the upload (print server offline, too large) is shown as it is", async () => {
    const r = await officeFileToPdf(docx, deps([], { getSlot: async () => ({ ok: false, error: "offline words" }) }));
    expect(r).toEqual({ ok: false, reason: "offline words" });
  });
});
