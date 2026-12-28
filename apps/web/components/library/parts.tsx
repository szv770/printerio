"use client";

import { Check, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button, Input, Skeleton } from "@/components/ui";

export const SELECT_CLASS =
  "min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 text-base focus-visible:outline-none focus-visible:shadow-[var(--ring)]";

export const CARD_CLASS = "overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]";

/** One file in the library: tap to put it in (or take it out of) the booklet. */
export function FileButton({ label, chosen, onToggle, ariaLabel }: { label: string; chosen: boolean; onToggle: () => void; ariaLabel?: string }) {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      aria-label={ariaLabel}
      onClick={onToggle}
      dir="auto"
      className={`inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-[var(--radius-control)] border px-3 py-1 text-start text-[13px] font-medium focus-visible:outline-none focus-visible:shadow-[var(--ring)] ${
        chosen
          ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
          : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-2)] hover:bg-[var(--color-surface-2)]"
      }`}
    >
      {chosen && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </button>
  );
}

const ARROW_CLASS =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:shadow-[var(--ring)] disabled:opacity-40";

export function ArrowButton({ back, label, disabled, onClick }: { back: boolean; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className={ARROW_CLASS}>
      {back ? <ChevronLeft className="h-5 w-5" aria-hidden="true" /> : <ChevronRight className="h-5 w-5" aria-hidden="true" />}
    </button>
  );
}

/** Previous and next arrows around a list: how a volume or a year is chosen. */
export function Stepper({ name, value, options, onChange }: { name: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) {
  const at = options.findIndex((o) => o.value === value);
  const step = (by: number) => {
    const next = options[at + by];
    if (next) onChange(next.value);
  };
  return (
    <div className="flex items-center gap-2">
      <ArrowButton back label={`Previous ${name.toLowerCase()}`} disabled={at <= 0} onClick={() => step(-1)} />
      <select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} className={`${SELECT_CLASS} flex-1 text-center [text-align-last:center]`}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ArrowButton back={false} label={`Next ${name.toLowerCase()}`} disabled={at < 0 || at >= options.length - 1} onClick={() => step(1)} />
    </div>
  );
}

/** A list of places on the page to jump to. */
export function JumpSelect({ label, options }: { label: string; options: { id: string; label: string }[] }) {
  return (
    <select aria-label={label} value="" dir="auto" onChange={(e) => document.getElementById(e.target.value)?.scrollIntoView({ block: "start" })} className={SELECT_CLASS}>
      <option value="" disabled>
        {label}
      </option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative min-w-0">
      <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]" aria-hidden="true" />
      <Input aria-label="Search this list" type="search" placeholder="Search (a name, a topic, a parsha)" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" className="ps-10" dir="auto" />
    </div>
  );
}

export function NoMatch({ onClear }: { onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[var(--radius-card)] border border-dashed border-[var(--color-border-strong)] px-4 py-8 text-center">
      <p className="text-sm text-[var(--color-muted)]">Nothing matches your search.</p>
      <Button type="button" variant="secondary" size="sm" onClick={onClear}>
        Clear search
      </Button>
    </div>
  );
}

/** Placeholder rows in the shape of the list that is coming. */
export function SkeletonRows({ rows = 5, label }: { rows?: number; label: string }) {
  return (
    <div role="status" className={CARD_CLASS}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="flex flex-col gap-2 border-t border-[var(--color-border)] p-4 first:border-t-0">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      ))}
    </div>
  );
}

/** Who the text comes from, small, at the bottom of a part of the library. */
export function Credit({ children }: { children: React.ReactNode }) {
  return <p className="text-center text-xs leading-5 text-[var(--color-muted)] [text-wrap:balance]">{children}</p>;
}
