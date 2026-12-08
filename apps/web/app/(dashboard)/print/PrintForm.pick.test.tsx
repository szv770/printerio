// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";

// The server actions pull in server-only modules; the form only needs their names here.
vi.mock("./actions", () => ({ submitPrintJobAction: vi.fn() }));
vi.mock("./preview-action", () => ({ previewBookletAction: vi.fn() }));
vi.mock("./stage-upload-action", () => ({ createUploadSlotAction: vi.fn() }));
// pdf.js needs a real canvas and worker; these tests are about which controls render, not the pictures.
vi.mock("@/lib/pdf/render-page", () => ({ renderPdfPageToCanvas: vi.fn(async () => true) }));
vi.mock("@/components/print/PagePicker", () => ({
  PagePicker: ({ totalPages }: { totalPages: number }) => <div data-testid="page-picker">{totalPages} page boxes</div>,
}));

// Lets a test hold pdf-lib's parse open - on a phone, parsing a 54-page scan takes seconds.
const parseGate = vi.hoisted(() => ({ hold: null as Promise<void> | null }));
vi.mock("pdf-lib", async (importOriginal) => {
  const real = await importOriginal<typeof import("pdf-lib")>();
  // Every other static (create, ...) is inherited from the real class.
  const GatedPDFDocument = Object.create(real.PDFDocument) as typeof real.PDFDocument;
  GatedPDFDocument.load = async (...args: Parameters<typeof real.PDFDocument.load>) => {
    const hold = parseGate.hold;
    if (hold) await hold;
    return real.PDFDocument.load(...args);
  };
  return { ...real, PDFDocument: GatedPDFDocument };
});

import { PrintForm } from "./PrintForm";

const caps = { duplex: true, color: false, staple: true, booklet: true, punch: true };
const raw = { id: "p1", label: "Kyocera", description: null, isRaw: true, declaredPaperSizes: ["letter", "11x17"], declaredCapabilities: caps, printerOnline: true };

/** A 54-page text PDF, like one exported from a word processor. */
async function vectorPdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) doc.addPage([612, 792]).drawText(`Page ${i}`, { x: 72, y: 700, size: 24, font });
  return doc.save();
}

/** A noise PNG, so it does not compress: each page of a scan is one big picture. */
function noisePng(w: number, h: number): Uint8Array {
  const row = 1 + w * 3;
  const rawRows = Buffer.alloc(row * h);
  const noise = randomBytes(w * 3 * h);
  for (let y = 0; y < h; y++) noise.copy(rawRows, y * row + 1, y * w * 3, (y + 1) * w * 3);
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rawRows, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A 54-page scan, about 5.5 MB, like the one in the 2026-11-29 report. */
async function scannedPdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const img = await doc.embedPng(noisePng(185, 185));
    doc.addPage([612, 792]).drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
  }
  return doc.save();
}

function pdfFile(bytes: Uint8Array, name: string): File {
  return new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
}

function pick(input: HTMLElement, files: File[]) {
  fireEvent.change(input, { target: { files } });
}

function renderForm() {
  render(<PrintForm printerProfiles={[raw]} maxUploadBytes={50 * 1024 * 1024} />);
  return screen.getByLabelText("Choose a file to print");
}

let scanned: Uint8Array;
let vector: Uint8Array;
beforeAll(async () => {
  [scanned, vector] = await Promise.all([scannedPdf(54), vectorPdf(54)]);
}, 60_000);

afterEach(cleanup);

describe("PrintForm: picking a PDF offers the tap-to-pick page grid", () => {
  it("the test scan is the size and length of the reported file", () => {
    expect(scanned.byteLength).toBeGreaterThan(5 * 1024 * 1024);
    expect(scanned.byteLength).toBeLessThan(6 * 1024 * 1024);
  });

  for (const [kind, get] of [
    ["text", () => vector],
    ["scanned", () => scanned],
  ] as const) {
    it(`a 54-page ${kind} PDF: Some pages shows the Tap/Type toggle and the page grid`, async () => {
      const input = renderForm();
      await act(async () => pick(input, [pdfFile(get(), "Farbrengen with the Rebbe.pdf")]));
      await waitFor(() => expect(screen.getAllByText(/54 pages/).length).toBeGreaterThan(0));
      fireEvent.click(screen.getByRole("radio", { name: "Some pages" }));
      expect(screen.getByRole("radio", { name: "Tap pages" })).toBeTruthy();
      expect(screen.getByTestId("page-picker").textContent).toBe("54 page boxes");
    });
  }
});

describe("PrintForm: a second file-input change while the first file is still being read", () => {
  /** A file whose bytes arrive only when the test says so - a phone reading a 5.5 MB scan from storage. */
  function slowFile(bytes: Uint8Array, name: string) {
    const file = pdfFile(bytes, name);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = file.arrayBuffer.bind(file);
    Object.defineProperty(file, "arrayBuffer", { value: async () => (await gate, real()) });
    return { file, release };
  }

  it("an empty change (the picker re-fired with no file) is the last word: no stale page count, no half-shown picker", async () => {
    const input = renderForm();
    const first = slowFile(scanned, "Farbrengen with the Rebbe.pdf");
    await act(async () => pick(input, [first.file]));
    await act(async () => pick(input, []));
    await act(async () => {
      first.release();
      await new Promise((r) => setTimeout(r, 200));
    });
    // The superseded read must not write its page count back over the newer (empty) pick.
    expect(screen.queryByText(/54 pages/)).toBeNull();
    expect(screen.getByText("Choose a file to get started.")).toBeTruthy();
  });

  // The 2026-11-29 report, exactly: a newer change landing while pdf-lib parses the first file used to leave
  // "54 pages" in the summary line and the plain "Pages to print" box (the page count without the bytes).
  it("a change during the page-count parse: no '54 pages' with a plain text box, the newer pick wins", async () => {
    const input = renderForm();
    let release!: () => void;
    parseGate.hold = new Promise<void>((r) => (release = r));
    await act(async () => pick(input, [pdfFile(scanned, "Farbrengen with the Rebbe.pdf")]));
    await act(async () => new Promise((r) => setTimeout(r, 50))); // read done, header ok, bytes kept, parse held
    parseGate.hold = null;
    await act(async () => pick(input, []));
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(screen.queryByText(/54 pages/)).toBeNull();
    expect(screen.getByText("Choose a file to get started.")).toBeTruthy();
  });

  it("a re-pick of the same file during the parse ends with the toggle and the grid", async () => {
    const input = renderForm();
    let release!: () => void;
    parseGate.hold = new Promise<void>((r) => (release = r));
    await act(async () => pick(input, [pdfFile(scanned, "Farbrengen with the Rebbe.pdf")]));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    parseGate.hold = null;
    await act(async () => pick(input, [pdfFile(scanned, "Farbrengen with the Rebbe.pdf")]));
    await act(async () => release());
    await waitFor(() => expect(screen.getAllByText(/54 pages/).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole("radio", { name: "Some pages" }));
    expect(screen.getByRole("radio", { name: "Tap pages" })).toBeTruthy();
    expect(screen.getByTestId("page-picker").textContent).toBe("54 page boxes");
  });

  it("a second pick that skips the browser preview does not inherit the first file's page count", async () => {
    const input = renderForm();
    const first = slowFile(scanned, "Farbrengen with the Rebbe.pdf");
    await act(async () => pick(input, [first.file]));
    // Over the in-browser preview threshold: the form shows no page count for this one.
    const big = pdfFile(new Uint8Array(9 * 1024 * 1024), "big.pdf");
    await act(async () => pick(input, [big]));
    await act(async () => {
      first.release();
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(screen.queryByText(/54 pages/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Some pages" }));
    expect(screen.queryByRole("radio", { name: "Tap pages" })).toBeNull();
    expect(screen.getByLabelText("Pages to print")).toBeTruthy();
  });

  it("picking the same file twice in a row still ends with the toggle and the grid", async () => {
    const input = renderForm();
    const first = slowFile(scanned, "Farbrengen with the Rebbe.pdf");
    await act(async () => pick(input, [first.file]));
    await act(async () => pick(input, [pdfFile(scanned, "Farbrengen with the Rebbe.pdf")]));
    await act(async () => first.release());
    await waitFor(() => expect(screen.getAllByText(/54 pages/).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole("radio", { name: "Some pages" }));
    expect(screen.getByRole("radio", { name: "Tap pages" })).toBeTruthy();
    expect(screen.getByTestId("page-picker")).toBeTruthy();
  });
});

describe("PrintForm: a PDF with Type 3 fonts asks before anything is sent", () => {
  it("shows the yellow choice, keeps Print disabled until the member picks the picture copy", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.context.register(doc.context.obj({ Type: "Font", Subtype: "Type3", FontBBox: [0, 0, 1, 1], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: {}, Encoding: {}, FirstChar: 0, LastChar: 0, Widths: [0] }));
    const input = renderForm();
    await act(async () => pick(input, [pdfFile(await doc.save(), "chrome-save.pdf")]));
    await waitFor(() => expect(screen.getByTestId("type3-choice")).toBeTruthy());
    const print = () => screen.getByRole("button", { name: /^Print$/ }) as HTMLButtonElement;
    expect(print().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Print as a picture copy" }));
    expect(screen.queryByTestId("type3-choice")).toBeNull();
    expect(screen.getByText(/Printing as a picture copy/)).toBeTruthy();
    expect(print().disabled).toBe(false);
  });
});
