// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

// A fake pdf.js: counts which pages get drawn, and can be told that one page cannot be drawn.
const fake = vi.hoisted(() => ({
  numPages: 56,
  badPage: 0,
  renders: [] as number[],
  cancels: 0,
  destroyed: 0,
}));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: fake.numPages,
      getPage: async (n: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 792 * scale, height: 612 * scale }),
        render: () => {
          if (n === fake.badPage) return { promise: Promise.reject(new Error("JBIG2 not supported")), cancel() {} };
          fake.renders.push(n);
          return { promise: Promise.resolve(), cancel: () => void fake.cancels++ };
        },
        cleanup() {},
      }),
    }),
    destroy: async () => void fake.destroyed++,
  }),
}));

// A hand-driven IntersectionObserver: the test says which sides are near the visible slide.
const observers: { cb: IntersectionObserverCallback; el?: Element; init?: IntersectionObserverInit }[] = [];
class FakeIO {
  private rec: (typeof observers)[number];
  constructor(cb: IntersectionObserverCallback, init?: IntersectionObserverInit) {
    this.rec = { cb, init };
    observers.push(this.rec);
  }
  observe(el: Element) {
    this.rec.el = el;
  }
  disconnect() {}
}
function setNear(sideIndexes: number[], near: boolean) {
  const boxes = screen.getAllByRole("figure").map((f) => f.firstElementChild);
  act(() => {
    for (const i of sideIndexes) {
      for (const o of observers.filter((x) => x.el === boxes[i])) {
        o.cb([{ isIntersecting: near, target: o.el! } as IntersectionObserverEntry], o as unknown as IntersectionObserver);
      }
    }
  });
}

import { BookletPreview } from "./BookletPreview";

const data = { pdfBase64: btoa("%PDF-fake"), bindingSide: "left" as const, sheets: 14, blankPagesAdded: 2 };

beforeEach(() => {
  Object.assign(fake, { numPages: 56, badPage: 0, renders: [], cancels: 0, destroyed: 0 });
  observers.length = 0;
  vi.stubGlobal("IntersectionObserver", FakeIO);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function loaded() {
  render(<BookletPreview data={data} />);
  await screen.findByText("1 of 56");
  await waitFor(() => expect(screen.getAllByRole("figure")).toHaveLength(56));
}

describe("BookletPreview", () => {
  it("draws nothing until a side is near view, then only the sides that are (a 56-side scan stays a few bitmaps)", async () => {
    await loaded();
    expect(fake.renders).toEqual([]);
    // Watches against the carousel itself, so the margin reaches the neighbouring slides.
    expect(observers[0]!.init?.root).toBe(screen.getByLabelText(/swipe sideways/));
    expect(observers[0]!.init?.rootMargin).toBe("0px 100%");

    setNear([0, 1], true);
    await waitFor(() => expect([...fake.renders].sort((a, b) => a - b)).toEqual([1, 2]));
    expect(screen.getByText("Sheet 1, front").closest("figure")!.querySelector("canvas")!.width).toBeGreaterThan(0);
  });

  it("lets go of a side's picture once it is far away, and draws it again when it comes back", async () => {
    await loaded();
    setNear([0], true);
    await waitFor(() => expect(fake.renders).toEqual([1]));
    const canvas = screen.getAllByRole("figure")[0]!.querySelector("canvas")!;
    expect(canvas.width).toBeGreaterThan(0);

    setNear([0], false);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);

    setNear([0], true);
    await waitFor(() => expect(fake.renders).toEqual([1, 1]));
    expect(canvas.width).toBeGreaterThan(0);
  });

  it("one page that cannot be drawn does not blank the others, and says so", async () => {
    fake.badPage = 2;
    await loaded();
    setNear([0, 1, 2], true);
    await screen.findByText(/Some pages could not be drawn here/);
    await waitFor(() => expect([...fake.renders].sort((a, b) => a - b)).toEqual([1, 3]));
    expect(screen.queryByText(/could not be drawn in this browser/)).toBeNull();
  });

  it("keeps the counter, caption and fold line", async () => {
    await loaded();
    expect(screen.getByText("Left binding")).toBeTruthy();
    expect(screen.getByText(/14 sheets, printed on both sides/).textContent).toContain("Includes 2 blank pages at the end.");
    expect(screen.getByText("Sheet 28, back")).toBeTruthy();
    expect(screen.getAllByRole("figure")[0]!.querySelector(".border-dashed")).toBeTruthy();
  });

  it("frees the parsed booklet when the preview closes", async () => {
    await loaded();
    cleanup();
    await waitFor(() => expect(fake.destroyed).toBe(1));
  });
});
