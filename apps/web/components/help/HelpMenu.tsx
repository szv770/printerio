"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { HelpCircle, X, PlayCircle } from "lucide-react";
import { HELP_TOPICS, TOUR_HOME, helpTopicFor, tourEnabled } from "@/lib/onboarding-content";
import { routes } from "@/lib/routes";
import { startTour } from "@/lib/tour-state";

/**
 * The Help button and its box: short answers for the page the person is on, and "Show me around" when the tour is
 * switched on. The tour itself is TourHost, mounted by the shell.
 */
export function HelpMenu({
  userId,
  variant,
  compact = false,
  canAskPrintio = false,
  pathnameOverride,
}: {
  userId: string;
  variant: "student" | "admin";
  /** A round "?" for the phone top bar. */
  compact?: boolean;
  /** School admins: they may let the Printio team in (Admin, Help from Printio). */
  canAskPrintio?: boolean;
  /** Dev preview only: pretend to be on this page. */
  pathnameOverride?: string;
}) {
  const realPathname = usePathname();
  const pathname = pathnameOverride ?? realPathname ?? "";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  function showMeAround() {
    setOpen(false);
    startTour(userId);
    if (pathname !== TOUR_HOME[variant]) router.push(TOUR_HOME[variant]);
  }

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-tour="help-button"
        onClick={() => setOpen(true)}
        aria-label={compact ? "Help" : undefined}
        aria-haspopup="dialog"
        className={
          compact
            ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-2)] transition-colors hover:bg-[var(--color-surface-2)]"
            : "flex items-center gap-1.5 text-sm text-[var(--color-muted)] hover:text-[var(--color-text)]"
        }
      >
        <HelpCircle className={compact ? "h-5 w-5" : "h-4 w-4"} aria-hidden="true" />
        {compact ? null : "Help"}
      </button>

      {open && (
        <HelpDialog pathname={pathname} variant={variant} canAskPrintio={canAskPrintio} onClose={close} onStartTour={tourEnabled() ? showMeAround : undefined} />
      )}

    </>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])';

/**
 * Drawn into document.body: inside the header (backdrop blur) or the sliding side menu (transform) a "fixed" box is
 * trapped in that element and opens off the screen.
 */
function HelpDialog({
  pathname,
  variant,
  canAskPrintio,
  onClose,
  onStartTour,
}: {
  pathname: string;
  variant: "student" | "admin";
  canAskPrintio: boolean;
  onClose: () => void;
  onStartTour?: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Capture phase, so Escape closes Help only and not also the menu drawer behind it.
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const at = document.activeElement;
      const outside = !panelRef.current.contains(at) || at === panelRef.current;
      if (e.shiftKey ? outside || at === first : outside || at === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        tabIndex={-1}
        className="flex max-h-[85dvh] w-full max-w-md flex-col gap-4 rounded-xl bg-[var(--color-surface)] p-5 text-left text-[var(--color-text)] shadow-xl outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="help-title" className="text-lg font-semibold">
            Help
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="-m-2 flex h-11 w-11 items-center justify-center rounded-lg text-[var(--color-muted)] hover:bg-[var(--color-surface-2)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto text-sm">
          <dl className="flex flex-col gap-4">
            {HELP_TOPICS[helpTopicFor(pathname)].map((entry) => (
              <div key={entry.q}>
                <dt className="font-semibold">{entry.q}</dt>
                <dd className="mt-0.5 text-[var(--color-text-2)]">{entry.a}</dd>
              </div>
            ))}
          </dl>
          <p className="border-t border-[var(--color-border)] pt-3 text-[var(--color-muted)]">
            Still stuck?{" "}
            {canAskPrintio ? (
              <Link href={routes.adminSupport} onClick={onClose} className="font-medium text-[var(--color-primary)] hover:underline">
                Get help from Printio
              </Link>
            ) : (
              "Ask your admin."
            )}
          </p>
          {onStartTour && (
            <button
              type="button"
              onClick={onStartTour}
              className="flex min-h-11 items-center gap-2 self-start font-medium text-[var(--color-primary)]"
            >
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
              Show me around
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
