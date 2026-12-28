"use client";

import { useState } from "react";
import { ChevronUp, Printer, X } from "lucide-react";
import { Button, FormError } from "@/components/ui";
import type { CartItem } from "@/lib/library/cart";

/** The files picked so far, floating at the bottom: what they are, and the next step. */
export function ChosenBar({
  cart,
  printing,
  notice,
  error,
  onPrint,
  onBooklet,
  onRemove,
  onClear,
}: {
  cart: CartItem[];
  printing: boolean;
  notice?: string;
  error?: string;
  onPrint: () => void;
  onBooklet: () => void;
  onRemove: (url: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const one = cart.length === 1;
  return (
    <div
      role="region"
      aria-label="Chosen files"
      className="sticky bottom-[var(--sticky-bottom,0.75rem)] z-30 mt-4 rounded-[1.25rem] border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-3 shadow-[var(--shadow-pop)]"
    >
      {open && (
        <ul className="mb-2 max-h-[40vh] divide-y divide-[var(--color-border)] overflow-y-auto border-b border-[var(--color-border)]">
          {cart.map((i) => (
            <li key={i.url} className="flex items-center gap-2">
              <span dir="auto" className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                {i.title}
              </span>
              <button type="button" aria-label={`Remove ${i.title}`} onClick={() => onRemove(i.url)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--color-muted)] hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-control)] px-1 text-start focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
          >
            <ChevronUp className={`h-4 w-4 shrink-0 text-[var(--color-muted)] ${open ? "rotate-180" : ""}`} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">
                {cart.length} {one ? "file" : "files"} chosen
              </span>
              <span className="flex min-w-0 gap-1 text-[13px] text-[var(--color-muted)]">
                <bdi className="truncate">{cart.slice(0, 2).map((i) => i.title).join(", ")}</bdi>
                {cart.length > 2 && <span className="shrink-0">+{cart.length - 2} more</span>}
              </span>
            </span>
          </button>
          <Button type="button" variant="ghost" size="sm" onClick={onClear}>
            Clear
          </Button>
        </div>
        <div className="flex gap-2">
          {one && (
            <Button type="button" className="flex-1 sm:flex-none" onClick={onPrint} pending={printing} pendingLabel="Getting the file...">
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print
            </Button>
          )}
          <Button type="button" className="flex-1 sm:flex-none" variant={one ? "secondary" : "primary"} onClick={onBooklet} disabled={printing}>
            Make a booklet
          </Button>
        </div>
      </div>
      {notice && (
        <p role="status" className="mt-2 text-sm text-[var(--color-muted)]">
          {notice}
        </p>
      )}
      {error && (
        <div className="mt-2">
          <FormError message={error} />
        </div>
      )}
    </div>
  );
}
