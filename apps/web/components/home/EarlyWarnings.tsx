"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight, LifeBuoy, X } from "lucide-react";
import { Sentences } from "@/components/ui/Sentences";
import type { AdminNote } from "@/lib/health/warnings";
import { routes } from "@/lib/routes";

/** "Know before they do": a calm note per open problem above "Needs attention", and one quiet line once it is solved. */
export function EarlyWarnings({ notes, solved }: { notes: AdminNote[]; solved: { id: string; text: string }[] }) {
  const dismissed = useSyncExternalStore(subscribe, read, () => null);
  // Solved lines wait for the browser, so a dismissed one never flashes up.
  const gone = dismissed === null ? null : parse(dismissed);
  const lines = gone ? solved.filter((s) => !gone.includes(s.id)) : [];
  if (notes.length === 0 && lines.length === 0) return null;
  return (
    <section aria-label="Early warnings" className="mb-6 flex flex-col gap-2">
      {notes.map((n) => (
        <div
          key={n.id}
          role="status"
          className="flex items-start gap-3 rounded-[var(--radius-card)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-3 sm:px-5"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#fdf1cf] text-[#7a5600]">
            {n.team ? <LifeBuoy className="h-5 w-5" aria-hidden="true" /> : <AlertTriangle className="h-5 w-5" aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1 self-center">
            <p className="printio-text text-[15px] font-medium">
              <Sentences>{n.text}</Sentences>
            </p>
            {n.detail && (
              <p className="printio-text text-[13px] text-[var(--color-muted)]">
                <Sentences>{n.detail}</Sentences>
              </p>
            )}
            <p className="flex flex-wrap gap-x-5">
              <NoteLink href={n.href}>{n.action}</NoteLink>
              {n.team && <NoteLink href={routes.adminSupport}>Help from Printio</NoteLink>}
            </p>
          </div>
        </div>
      ))}
      {lines.map((s) => (
        <div key={s.id} className="flex items-center gap-2 pl-1 text-[13px] text-[var(--color-muted)]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" aria-hidden="true" />
          <p className="printio-text min-w-0 flex-1">{s.text}</p>
          <button
            type="button"
            onClick={() => dismiss(s.id)}
            aria-label={`Dismiss: ${s.text}`}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </section>
  );
}

function NoteLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-9 items-center gap-0.5 text-sm font-medium text-[var(--color-primary)]">
      {children}
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}

const KEY = "printio.warnings.dismissed";
const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

function read(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function parse(raw: string): string[] {
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function dismiss(id: string) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...parse(read()), id].slice(-30)));
  } catch {
    // Private mode: it comes back on the next load.
  }
  listeners.forEach((l) => l());
}
