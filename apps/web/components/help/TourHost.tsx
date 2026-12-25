"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button, Sentences } from "@/components/ui";
import { TOURS, TOUR_HOME, tourEnabled, type TourStep, type TourVariant } from "@/lib/onboarding-content";
import { endTour, readTourStep, setTourStep, subscribeTour } from "@/lib/tour-state";
import { padRect, placeCard, type CardPlace, type Rect } from "@/lib/tour-position";

/**
 * The guided tour, mounted once in each shell. It shows only on its own page (Home, or the admin Overview), points only
 * at things that are on the screen right now, and never covers them. Skip and Esc always end it.
 */
export function TourHost({ variant, pathname }: { variant: TourVariant; pathname: string }) {
  const step = useSyncExternalStore(subscribeTour, readTourStep, () => null);
  const enabled = tourEnabled();
  useEffect(() => {
    // Switched off: forget any half-finished tour left in this tab.
    if (!enabled && readTourStep() !== null) endTour();
  }, [enabled]);
  if (!enabled || step === null || pathname !== TOUR_HOME[variant]) return null;
  return <Tour steps={TOURS[variant]} step={step} />;
}

/** On screen (or scrollable to): drawn, not hidden, and not slid away sideways like a closed menu. */
function visibleTarget(step: TourStep): HTMLElement | null {
  for (const selector of step.targets) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.right <= 0 || r.left >= window.innerWidth) continue;
      if (getComputedStyle(el).visibility === "hidden" || el.closest("[inert]")) continue;
      return el;
    }
  }
  return null;
}

/** Room a sticky top bar takes; a target scrolled "to the top" stays below it. */
const HEADER = 72;

/** Scroll so the target is in view with room for the card above or below it. Fixed bars do not move and need nothing. */
function bringIntoView(el: HTMLElement, cardHeight: number, viewHeight: number) {
  // First inside its own scrolling box (the admin side menu on a short screen).
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  const r = el.getBoundingClientRect();
  const roomBelow = viewHeight - r.bottom;
  const roomAbove = r.top;
  const inView = r.top >= HEADER && r.bottom <= viewHeight - HEADER;
  if (inView && Math.max(roomBelow, roomAbove) >= cardHeight + 28) return;
  // A sticky bar or menu stays put however far the page scrolls.
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    const position = getComputedStyle(node).position;
    if (position === "fixed" || position === "sticky") return;
  }
  window.scrollBy({ top: r.top - HEADER, behavior: "auto" });
}

interface Shown {
  index: number;
  total: number;
  hole: Rect;
}

function Tour({ steps, step }: { steps: TourStep[]; step: number }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const direction = useRef<1 | -1>(1);
  const [shown, setShown] = useState<Shown | null>(null);
  const [place, setPlace] = useState<CardPlace | null>(null);

  // Find this step's target (waiting a moment for a page still loading), or move past a step that has none.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    let scrolled = "";

    function measure() {
      const current = steps[step];
      const el = current ? visibleTarget(current) : null;
      if (!el) {
        tries += 1;
        if (tries < 30) { // about 4.5 s, for a slow page
          timer = setTimeout(measure, 150);
          return;
        }
        // Nothing to point at: the next step in the direction of travel; off either end means the tour is over.
        let to = step + direction.current;
        while (steps[to] && !visibleTarget(steps[to]!)) to += direction.current;
        if (!steps[to] && direction.current === -1) {
          to = step + 1;
          while (steps[to] && !visibleTarget(steps[to]!)) to += 1;
          direction.current = 1;
        }
        if (steps[to]) setTourStep(to);
        else endTour();
        return;
      }
      const vv = window.visualViewport;
      const view = { width: document.documentElement.clientWidth, height: vv?.height ?? window.innerHeight };
      const key = `${view.width}x${view.height}`;
      if (scrolled !== key) {
        // Once per screen size (start, rotation, keyboard), so the person can still scroll.
        scrolled = key;
        bringIntoView(el, cardRef.current?.offsetHeight || 180, view.height);
      }
      const r = el.getBoundingClientRect();
      const present = steps.map((s, i) => i === step || visibleTarget(s) !== null);
      const next: Shown = {
        index: present.slice(0, step).filter(Boolean).length,
        total: present.filter(Boolean).length,
        hole: padRect({ top: r.top - (vv?.offsetTop ?? 0), left: r.left, width: r.width, height: r.height }, 6, view),
      };
      setShown((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    }

    function again() {
      clearTimeout(timer);
      timer = setTimeout(measure, 50);
    }

    measure();
    // A slow check as well as the events: late content above the target moves it without any event.
    const watch = setInterval(() => tries === 0 && measure(), 400);
    window.addEventListener("resize", again);
    window.addEventListener("scroll", again, true);
    window.visualViewport?.addEventListener("resize", again);
    window.visualViewport?.addEventListener("scroll", again);
    return () => {
      clearTimeout(timer);
      clearInterval(watch);
      window.removeEventListener("resize", again);
      window.removeEventListener("scroll", again, true);
      window.visualViewport?.removeEventListener("resize", again);
      window.visualViewport?.removeEventListener("scroll", again);
    };
  }, [steps, step]);

  // Place the card from its real size, before it is painted.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !shown) return;
    const vv = window.visualViewport;
    const view = { width: document.documentElement.clientWidth, height: vv?.height ?? window.innerHeight };
    // scrollHeight: the full height, also when an earlier step capped it.
    const next = placeCard(shown.hole, view, { width: card.offsetWidth, height: card.scrollHeight + 2 });
    next.top += vv?.offsetTop ?? 0;
    setPlace(next);
  }, [shown]);

  // The page behind stays still; focus comes to the card and goes back where it was at the end.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        endTour();
        return;
      }
      if (e.key !== "Tab" || !cardRef.current) return;
      const items = [...cardRef.current.querySelectorAll<HTMLElement>("button")];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const to = at === -1 ? 0 : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      e.preventDefault();
      items[to]?.focus();
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.documentElement.style.overflow = overflow;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const ready = !!shown && !!place;
  useEffect(() => {
    if (ready) cardRef.current?.querySelector<HTMLElement>("[data-next]")?.focus({ preventScroll: true });
  }, [ready, step]);

  const current = steps[step];
  if (!current) return null;
  const isLast = !!shown && shown.index === shown.total - 1;
  const top = shown ? shown.hole.top + (window.visualViewport?.offsetTop ?? 0) : 0;

  function go(by: 1 | -1) {
    let to = step + by;
    while (steps[to] && !visibleTarget(steps[to]!)) to += by;
    direction.current = by;
    if (steps[to]) {
      setShown(null);
      setPlace(null);
      setTourStep(to);
    } else if (by === 1) endTour();
  }

  return createPortal(
    // Catches taps outside the card so the page is not used by accident; Skip and Esc are the ways out.
    <div className={`fixed inset-0 z-[100] touch-none ${ready ? "" : "pointer-events-none"}`} data-testid="tour">
      {shown ? (
        <div
          aria-hidden="true"
          data-testid="tour-hole"
          className="pointer-events-none absolute rounded-xl ring-2 ring-[var(--color-primary)] shadow-[0_0_0_200vmax_rgb(0_0_0/0.6)]"
          style={{ top, left: shown.hole.left, width: shown.hole.width, height: shown.hole.height }}
        />
      ) : null}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label="Tour"
        aria-describedby="tour-text"
        className="absolute flex w-[min(20rem,calc(100%-1rem))] flex-col gap-3 overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-[var(--color-text)] shadow-2xl"
        style={place ? { top: place.top, left: place.left, maxHeight: place.maxHeight } : { top: 0, left: 0, opacity: 0 }}
      >
        <p className="text-[13px] text-[var(--color-muted)]">{shown ? `${shown.index + 1} of ${shown.total}` : " "}</p>
        <p id="tour-text" aria-live="polite" className="printio-text text-base font-semibold [text-wrap:balance]">
          <Sentences>{current.text}</Sentences>
        </p>
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" onClick={endTour} className="min-h-11">
            Skip
          </Button>
          <div className="flex gap-2">
            {shown && shown.index > 0 && (
              <Button type="button" variant="outline" onClick={() => go(-1)} className="min-h-11">
                Back
              </Button>
            )}
            <Button data-next type="button" onClick={() => (isLast ? endTour() : go(1))} className="min-h-11">
              {isLast ? "Done" : "Next"}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
