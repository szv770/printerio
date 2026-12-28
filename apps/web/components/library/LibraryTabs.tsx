"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PARTS, type Part } from "./library-parts";

/** The parts of the library as one row of pills that scrolls sideways on a narrow screen. */
export function LibraryTabs({ value, onChange, panelId }: { value: Part; onChange: (next: Part) => void; panelId: string }) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  function measure() {
    const el = row.current;
    if (el) setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }

  // Keep the chosen pill in view (moving only this row, never the page).
  useEffect(() => {
    const el = row.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !tab) return;
    const box = el.getBoundingClientRect();
    const at = tab.getBoundingClientRect();
    el.scrollLeft += at.left - box.left - (box.width - at.width) / 2;
    const t = setTimeout(measure, 0);
    return () => clearTimeout(t);
  }, [value]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const at = PARTS.findIndex((p) => p.value === value);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? PARTS.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = PARTS[(to + PARTS.length) % PARTS.length]!.value;
    onChange(next);
    row.current?.querySelector<HTMLElement>(`#library-tab-${next}`)?.focus();
  }

  const fade = "pointer-events-none absolute inset-y-0 w-10 from-[var(--color-bg)] to-transparent";
  return (
    <div className="relative -mx-4">
      <div ref={row} role="tablist" aria-label="Part of the library" onScroll={measure} className="flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {PARTS.map((p) => {
          const on = p.value === value;
          return (
            <button
              key={p.value}
              id={`library-tab-${p.value}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={panelId}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(p.value)}
              onKeyDown={onKeyDown}
              className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-medium focus-visible:outline-none focus-visible:shadow-[var(--ring)] ${
                on
                  ? "border-[var(--color-text)] bg-[var(--color-text)] text-[var(--color-bg)]"
                  : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      {more.left && <span aria-hidden="true" className={`${fade} left-0 bg-gradient-to-r`} />}
      {more.right && <span aria-hidden="true" className={`${fade} right-0 bg-gradient-to-l`} />}
    </div>
  );
}
