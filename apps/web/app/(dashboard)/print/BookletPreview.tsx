"use client";

import { errorReason } from "@/lib/ui/error-reason";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Spinner } from "@/components/ui";
import { pdfjsAssetOptions } from "@/lib/pdf/pdfjs-options";

export interface BookletPreviewData {
  /** Where to fetch the imposed PDF (a short-lived signed URL from the preview action). */
  pdfUrl?: string;
  /** Inline alternative used by the dev preview page. */
  pdfBase64?: string;
  bindingSide: "left" | "right";
  sheets: number;
  blankPagesAdded: number;
}

async function loadBytes(data: Pick<BookletPreviewData, "pdfUrl" | "pdfBase64">): Promise<Uint8Array> {
  if (data.pdfUrl) {
    const res = await fetch(data.pdfUrl);
    if (!res.ok) throw new Error(`preview download failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }
  return base64ToBytes(data.pdfBase64 ?? "");
}

const RENDER_WIDTH_CSS_PX = 560;

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

interface PageLike {
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: Record<string, unknown>): { promise: Promise<void>; cancel(): void };
  cleanup(): void;
}

interface Doc {
  pdf: { numPages: number; getPage(n: number): Promise<PageLike> };
  /** False once this copy is being destroyed (the preview closed or was replaced): its failures are not "blank pages". */
  alive: boolean;
}

/** One draw of one side. Cancelling it stops pdf.js mid-render. */
interface DrawJob {
  cancelled: boolean;
  task?: { cancel(): void };
}

type Draw = (n: number, canvas: HTMLCanvasElement, job: DrawJob) => Promise<"drawn" | "blank" | "cancelled">;

/**
 * One sheet side. Like the page picker's thumbnails, it is drawn only once it scrolls near view, but it also lets go of
 * its picture again once it is well out of view: at phone resolution a side is a ~4 MB bitmap, and a long booklet
 * (56 sides for a 54-page scan) held all at once was enough to crash Chrome on Android. The observer's root is the
 * carousel itself, so the margin reaches the neighbouring slides (a viewport margin never sees past the carousel's
 * own clipping) and a swipe usually lands on a side that is already drawn.
 */
function Side({ i, ratio, root, draw, failed, onBlank }: { i: number; ratio: number; root: RefObject<HTMLDivElement | null>; draw: Draw; failed: boolean; onBlank: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // A browser without IntersectionObserver just draws every side, as before.
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (last) setNear(last.isIntersecting);
      },
      { root: root.current, rootMargin: "0px 100%" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const c = canvas.current;
    if (!near || !c) return;
    const job: DrawJob = { cancelled: false };
    void draw(i + 1, c, job).then((result) => {
      if (result === "cancelled" || job.cancelled) return;
      if (result === "blank") onBlank();
      setDrawn(true);
    });
    return () => {
      job.cancelled = true;
      job.task?.cancel();
      // Free the bitmap; it is drawn again if the side comes back near view.
      c.width = 0;
      c.height = 0;
      setDrawn(false);
    };
  }, [near, i, draw, onBlank]);

  return (
    <figure className="w-[92%] max-w-[600px] shrink-0 snap-center sm:w-[560px]">
      <div ref={box} className="relative overflow-hidden rounded-md bg-white shadow-[var(--shadow-card)] ring-1 ring-black/10">
        <canvas ref={canvas} className="block h-auto w-full" style={{ aspectRatio: String(ratio) }} />
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-black/40" />
        {!drawn && !failed && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/70">
            <Spinner />
          </div>
        )}
      </div>
      <figcaption className="mt-1 text-xs text-[var(--color-muted)]">
        Sheet {Math.floor(i / 2) + 1}, {i % 2 === 0 ? "front" : "back"}
      </figcaption>
    </figure>
  );
}

/**
 * Shows the imposed booklet exactly as the printer will get it: one slide per sheet side (front, back), a dashed
 * line where it folds. Drawn to canvases with pdfjs-dist (Android Chrome cannot show a PDF inside the page), loaded
 * only once a preview has been asked for, and each side only while it is near view (see Side). Slides swipe on a
 * phone (scroll snap); the arrows are for a mouse.
 * The PDF already has left or right binding applied, so what is drawn is what is printed; the caption just says it.
 */
export function BookletPreview({ data }: { data: BookletPreviewData }) {
  const { pdfUrl, pdfBase64 } = data;
  const scroller = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [sides, setSides] = useState(data.sheets * 2);
  const [failed, setFailed] = useState(false);
  const [failReason, setFailReason] = useState<string | null>(null);
  const [someBlank, setSomeBlank] = useState(false);
  // The real sheet shape (Letter landscape for a regular booklet, 11x17 landscape for the large one), known after page 1.
  const [ratio, setRatio] = useState(792 / 612);
  const [current, setCurrent] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let task: { destroy(): Promise<void> } | null = null;
    let loaded: Doc | null = null;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const bytes = await loadBytes({ pdfUrl, pdfBase64 });
        if (cancelled) return;
        const loading = pdfjs.getDocument({ data: bytes, ...pdfjsAssetOptions() });
        task = loading;
        const pdf = (await loading.promise) as unknown as Doc["pdf"];
        if (cancelled) return;
        const base = (await pdf.getPage(1)).getViewport({ scale: 1 });
        if (cancelled) return;
        loaded = { pdf, alive: true };
        setRatio(base.width / base.height);
        setSides(pdf.numPages);
        setDoc(loaded);
      } catch (e) {
        console.error("booklet preview could not be drawn", e);
        if (!cancelled) {
          setFailed(true);
          setFailReason(errorReason(e));
        }
      }
    })();
    return () => {
      cancelled = true;
      if (loaded) loaded.alive = false;
      // Without this each preview kept its parsed copy of the booklet and its pdf.js worker until the tab died.
      void task?.destroy().catch(() => undefined);
    };
  }, [pdfUrl, pdfBase64]);

  const draw = useCallback<Draw>(
    async (n, canvas, job) => {
      if (!doc) return "cancelled";
      // One page that cannot be drawn (an image format this browser lacks) must not blank the others.
      try {
        const page = await doc.pdf.getPage(n);
        if (job.cancelled || !doc.alive) return "cancelled";
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (RENDER_WIDTH_CSS_PX / base.width) * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no 2d context");
        const render = page.render({ canvas, canvasContext: ctx, viewport });
        job.task = render;
        try {
          await render.promise;
        } finally {
          page.cleanup();
        }
        return job.cancelled ? "cancelled" : "drawn";
      } catch {
        return job.cancelled || !doc.alive ? "cancelled" : "blank";
      }
    },
    [doc],
  );
  const onBlank = useCallback(() => setSomeBlank(true), []);

  function go(delta: number) {
    const el = scroller.current;
    if (!el) return;
    const slide = el.firstElementChild as HTMLElement | null;
    el.scrollBy({ left: delta * ((slide?.offsetWidth ?? el.clientWidth) + 12), behavior: "smooth" });
  }

  function onScroll() {
    const el = scroller.current;
    const slide = el?.firstElementChild as HTMLElement | null;
    if (!el || !slide) return;
    setCurrent(Math.round(el.scrollLeft / (slide.offsetWidth + 12)));
  }

  const right = data.bindingSide === "right";

  return (
    <div className="mt-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3" data-testid="booklet-preview">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{right ? "Right binding" : "Left binding"}</p>
        <div className="flex items-center gap-1">
          <span className="mr-1 text-xs tabular-nums text-[var(--color-muted)]">
            {Math.min(current + 1, sides)} of {sides}
          </span>
          <button
            type="button"
            aria-label="Previous sheet side"
            onClick={() => go(-1)}
            className="flex h-11 w-11 items-center justify-center rounded-lg border [@media(pointer:fine)]:h-9 [@media(pointer:fine)]:w-9 border-[var(--color-border-strong)] bg-[var(--color-surface)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next sheet side"
            onClick={() => go(1)}
            className="flex h-11 w-11 items-center justify-center rounded-lg border [@media(pointer:fine)]:h-9 [@media(pointer:fine)]:w-9 border-[var(--color-border-strong)] bg-[var(--color-surface)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <p className="mt-0.5 text-xs text-[var(--color-muted)]">
        {data.sheets} {data.sheets === 1 ? "sheet" : "sheets"}, printed on both sides, folded on the dashed line.
        {right ? " Pages run right to left." : ""}
        {data.blankPagesAdded > 0 ? ` Includes ${data.blankPagesAdded} blank ${data.blankPagesAdded === 1 ? "page" : "pages"} at the end.` : ""}
      </p>

      <div
        ref={scroller}
        onScroll={onScroll}
        tabIndex={0}
        aria-label="Booklet sheets, swipe sideways to see each side"
        className="mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
      >
        {Array.from({ length: sides }, (_, i) => (
          <Side key={i} i={i} ratio={ratio} root={scroller} draw={draw} failed={failed} onBlank={onBlank} />
        ))}
      </div>
      {failed && <p className="mt-2 text-sm text-[var(--color-danger)]">The preview could not be drawn in this browser. Printing is not affected.{failReason ? ` (Reason: ${failReason})` : ""}</p>}
      {!failed && someBlank && (
        <p className="mt-2 text-sm text-[var(--color-warning-ink)]">Some pages could not be drawn here, so they may look blank. The booklet itself is still built and will print normally.</p>
      )}
    </div>
  );
}
