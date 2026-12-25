"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { HelpCircle, X, PlayCircle } from "lucide-react";
import { STUDENT_TOUR, ADMIN_TOUR, HELP_TOPICS, helpTopicFor, TOUR_ENABLED } from "@/lib/onboarding-content";
import { routes } from "@/lib/routes";
import { SpotlightTour, readTourSession, clearTourSession } from "./SpotlightTour";

function storageKey(userId: string): string {
  return `printio:onboarding:${userId}:done`;
}

/**
 * Mounted once in each layout shell ((dashboard)/layout.tsx and
 * admin/layout.tsx) - shows the first-login tour automatically (tracked in
 * localStorage, per-user, so a shared machine or multiple accounts don't
 * collide; a real cross-device "seen" flag would need a DB column, left as
 * a follow-up rather than racing this against unrelated in-flight schema
 * work), and is always reachable afterward via the Help button to replay
 * the tour or read the short answers for the page they are on.
 *
 * The tour itself is a full-viewport spotlight walkthrough (SpotlightTour)
 * that highlights the real element each step is about, rather than a plain
 * slideshow - this component just owns *when* it's showing (first login,
 * "Replay tour", resuming one already in progress after a cross-page
 * navigation) and records that the user has seen it.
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
  /** A round "?" for the phone top bar. It opens the same Help but never runs the tour (the menu's copy does). */
  compact?: boolean;
  /** School admins: they may let the Printio team in (Admin, Help from Printio). */
  canAskPrintio?: boolean;
  /** Dev preview only: pretend to be on this page. */
  pathnameOverride?: string;
}) {
  const realPathname = usePathname();
  const pathname = pathnameOverride ?? realPathname ?? "";
  const slides = variant === "admin" ? ADMIN_TOUR : STUDENT_TOUR;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [tourActive, setTourActive] = useState(false);
  const [tourStep, setTourStep] = useState(0);

  useEffect(() => {
    if (compact) return;
    if (!TOUR_ENABLED) {
      // Tour switched off: drop any half-finished tour left in this browser so it can never resume.
      clearTourSession();
      return;
    }
    // Reads browser-only APIs not available during SSR/hydration, so this
    // can only run as an effect (not a lazy useState initializer) without
    // risking a hydration mismatch - every piece of state above is already
    // at a safe default, so only these two need setting here.
    const resumeStep = readTourSession(variant);
    if (resumeStep !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTourStep(resumeStep);
      setTourActive(true);
      return;
    }
    try {
      if (!localStorage.getItem(storageKey(userId))) {
        // First login: jump straight into the spotlight tour, not the plain
        // Help dialog.
        setTourActive(true);
      }
    } catch {
      // localStorage unavailable (private browsing, blocked cookies/storage)
      // - just skip auto-start; Help is still reachable manually below.
    }
  }, [userId, variant, compact]);

  function markSeen() {
    try {
      localStorage.setItem(storageKey(userId), "1");
    } catch {
      // best-effort only - not worth surfacing an error over a UI nicety
    }
  }

  function endTour() {
    markSeen();
    clearTourSession();
    setTourActive(false);
  }

  function startTour() {
    setOpen(false);
    setTourStep(0);
    setTourActive(true);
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
        data-tour={compact ? undefined : "help-button"}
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
        <HelpDialog pathname={pathname} variant={variant} canAskPrintio={canAskPrintio} onClose={close} onStartTour={TOUR_ENABLED && !compact ? startTour : undefined} />
      )}

      {tourActive && (
        <SpotlightTour
          slides={slides}
          variant={variant}
          step={tourStep}
          setStep={setTourStep}
          onExit={endTour}
        />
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
