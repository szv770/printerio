"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface SearchSelectOption<V extends string> {
  value: V;
  label: string;
  /** A second, quieter line (measurements, what it means). */
  detail?: string;
  /** A small tag after the label ("New - untested"). */
  tag?: ReactNode;
}

/**
 * A dropdown with a search box: one button shows the choice; opening it shows a search field and the list. The search is the
 * caller's (`matches`), so it can know other names ("ledger" finds Tabloid / Ledger). Arrow keys move, Enter picks, Escape
 * closes; a click outside closes. Like Segmented, ONE hidden input carries the value.
 */
export function SearchSelect<V extends string>({
  name,
  label,
  value,
  options,
  onChange,
  matches,
  placeholder = "Search",
  emptyText = "Nothing matches",
  hint,
}: {
  name?: string;
  label: string;
  value: V;
  options: SearchSelectOption<V>[];
  onChange: (next: V) => void;
  matches: (query: string, option: SearchSelectOption<V>) => boolean;
  placeholder?: string;
  /** Shown when the search matches nothing; the search text follows it. */
  emptyText?: string;
  hint?: ReactNode;
}) {
  const labelId = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = options.filter((o) => matches(query, o));
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  function openList() {
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }

  function pick(v: V) {
    onChange(v);
    setOpen(false);
    button.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length === 0) return;
      setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const o = shown[active];
      if (o) pick(o.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
  }

  return (
    <div ref={root} className="relative">
      <p id={labelId} className="mb-1.5 text-sm font-medium">
        {label}
      </p>
      {name && <input type="hidden" name={name} value={value} />}
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={labelId}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openList();
          }
        }}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-left text-sm shadow-sm transition-colors hover:border-[var(--color-muted)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]"
      >
        <span className="min-w-0">
          <span className="font-medium">{current?.label}</span>
          {/* Only the measurements in the closed button; the longer note stays in the list. */}
          {current?.detail && <span className="ml-2 text-[var(--color-muted)]">{current.detail.split(" · ")[0]}</span>}
        </span>
        <ChevronDown aria-hidden className={`size-4 shrink-0 text-[var(--color-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-lg">
          <div className="flex items-center gap-2 border-b border-[var(--color-border)] px-3 focus-within:bg-[var(--color-border)]/20">
            <Search aria-hidden className="size-4 shrink-0 text-[var(--color-muted)]" />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={shown[active] ? `${listId}-${shown[active].value}` : undefined}
              aria-label={`Search ${label.toLowerCase()}`}
              value={query}
              placeholder={placeholder}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              // The site-wide focus ring is unlayered CSS, so a class cannot turn it off; the row shows focus instead.
              style={{ outline: "none" }}
              className="min-h-11 w-full border-0 bg-transparent text-sm shadow-none outline-none placeholder:text-[var(--color-muted)]"
            />
          </div>
          <ul id={listId} role="listbox" aria-labelledby={labelId} className="max-h-72 overflow-y-auto p-1">
            {shown.map((o, i) => {
              const selected = o.value === value;
              return (
                <li
                  key={o.value}
                  id={`${listId}-${o.value}`}
                  role="option"
                  aria-selected={selected}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => pick(o.value)}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${i === active ? "bg-[var(--color-border)]/50" : ""}`}
                >
                  <Check aria-hidden className={`size-4 shrink-0 text-[var(--color-primary)] ${selected ? "" : "invisible"}`} />
                  <span className="min-w-0">
                    <span className="block font-medium">
                      {o.label}
                      {o.tag && <span className="ml-2">{o.tag}</span>}
                    </span>
                    {o.detail && <span className="block text-xs text-[var(--color-muted)]">{o.detail}</span>}
                  </span>
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-3 py-3 text-sm text-[var(--color-muted)]">{emptyText} “{query}”.</li>}
          </ul>
        </div>
      )}
      {hint && <p className="mt-1.5 text-xs text-[var(--color-muted)]">{hint}</p>}
    </div>
  );
}
