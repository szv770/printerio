import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// The server actions pull in server-only modules; the form only needs their names here.
vi.mock("./actions", () => ({ submitPrintJobAction: vi.fn() }));
vi.mock("./preview-action", () => ({ previewBookletAction: vi.fn() }));
vi.mock("./stage-upload-action", () => ({ createUploadSlotAction: vi.fn() }));

import { PrintForm } from "./PrintForm";

const caps = { duplex: true, color: false, staple: true, booklet: true, punch: true };
const raw = { id: "p1", label: "Kyocera", description: null, isRaw: true, declaredPaperSizes: ["letter", "11x17"], declaredCapabilities: caps, printerOnline: true };

describe("PrintForm: the quick controls (static markup, the clean start)", () => {
  const html = renderToStaticMarkup(<PrintForm printerProfiles={[raw]} maxUploadBytes={50 * 1024 * 1024} />);

  it("shows Sides and Booklet on the main card, Paper size and Paper type under More options, and starts clean", () => {
    // Paper size is a dropdown with a search: closed, it shows the chosen size and its measurements.
    expect(html).toContain("Paper size");
    expect(html).toContain("8.5 × 11 in");
    expect(html).toContain('aria-haspopup="listbox"');
    for (const label of ["Single-sided", "Double-sided", "Letter", "Left binding", "Right binding", "More options", "Paper type"]) {
      expect(html, label).toContain(label);
    }
    // Paper size and type sit inside More options, after the main card.
    expect(html.indexOf("Paper size")).toBeGreaterThan(html.indexOf("More options"));
    expect(html.indexOf("Paper type")).toBeGreaterThan(html.indexOf("More options"));
    expect(html).toContain("Normal copy paper");
    // The clean start: single-sided, Letter, plain, no booklet.
    expect(html).toContain('<input type="hidden" name="sides" value="one"/>');
    expect(html).toContain('<input type="hidden" name="paperSize" value="letter"/>');
    expect(html).toContain('<input type="hidden" name="paperType" value="plain"/>');
    expect(html).toContain('<input type="hidden" name="booklet" value="none"/>');
  });

  it("offers the flip edge only once Double-sided is chosen, and the bypass tray warning only once special paper is", () => {
    expect(html).not.toContain("Short edge (like a notepad)");
    expect(html).not.toContain("Comes from the bypass tray");
  });

  it("offers a one-tap Labels preset under More options", () => {
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Labels<\/button>/);
    expect(html).toContain("no name stamp");
  });

  it("nothing is greyed out because of another choice", () => {
    expect(html).not.toMatch(/aria-disabled="true"/);
    expect(html).not.toMatch(/because a booklet/i);
  });

  it("a printer that does not declare 11x17 shows no Tabloid choice, and a Windows queue shows no paper type", () => {
    const queue = { ...raw, isRaw: false, declaredPaperSizes: ["letter"] };
    const q = renderToStaticMarkup(<PrintForm printerProfiles={[queue]} maxUploadBytes={50 * 1024 * 1024} />);
    expect(q).not.toContain("Paper size");
    expect(q).not.toContain("Paper type");
    expect(q).not.toContain('name="paperType"');
    expect(q).toContain("Single-sided");
  });
});

describe("PrintForm: on a phone", () => {
  it("keeps the print bar away until a file is chosen", () => {
    const html = renderToStaticMarkup(<PrintForm printerProfiles={[raw]} maxUploadBytes={1000} />);
    expect(html).toMatch(/data-testid="print-bar" class="hidden sm:block sticky/);
  });

  it("says at the top that there is no printer yet", () => {
    const html = renderToStaticMarkup(<PrintForm printerProfiles={[]} maxUploadBytes={1000} />);
    expect(html.indexOf("No printer is connected yet")).toBeLessThan(html.indexOf('type="file"'));
  });
});
