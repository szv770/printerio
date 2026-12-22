import { ChevronDown } from "lucide-react";
import { StatusDot } from "@/components/ui";
import type { HomeStatus, HomeTrayLine } from "@/lib/printers/home-status";

const PILL = {
  ok: "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
  warn: "bg-[var(--color-warning-soft)] text-[var(--color-warning-ink)]",
  unknown: "bg-[var(--color-surface-2)] text-[var(--color-text-2)]",
} as const;
const DOT = { ok: "success", warn: "warning", unknown: "neutral" } as const;
const LEVEL_WORD = { ok: "OK", low: "Low", empty: "Empty", unknown: "Not known" } as const;

function TrayList({ trays }: { trays: HomeTrayLine[] }) {
  return (
    <ul className="mt-2 space-y-1">
      {trays.map((t) => (
        <li key={t.key} className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
          <span className="text-[var(--color-text)] [overflow-wrap:anywhere]">
            {t.label}
            {t.label !== t.printerName && <span className="text-[var(--color-faint)]"> · {t.printerName}</span>}
            {t.mediaName && <span className="text-[var(--color-faint)]"> · {t.mediaName}</span>}
          </span>
          <span className="tabular-nums text-[var(--color-muted)]">
            {LEVEL_WORD[t.level]}
            {t.percent !== null && t.level !== "empty" ? ` · ${t.percent}%` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A calm one-line printer status near the top of member home. Tap to see the details (native <details>, no JS needed).
 * With nothing more to say it is a plain pill that does not open.
 */
export function PrinterStatusPill({ status, printerName }: { status: HomeStatus; printerName: string }) {
  const pill = (
    <StatusDot tone={DOT[status.tone]}>
      <span className="truncate">{status.headline}</span>
    </StatusDot>
  );
  const hasMore = status.details.length > 0 || status.adminNotes.length > 0 || status.trays.length > 0;
  const base = `inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 ${PILL[status.tone]}`;

  if (!hasMore) {
    return (
      <div data-testid="printer-status-pill">
        <span className={base} title={printerName}>
          {pill}
        </span>
      </div>
    );
  }

  return (
    <details className="group relative" data-testid="printer-status-pill">
      <summary className={`${base} cursor-pointer list-none focus-visible:outline-none focus-visible:shadow-[var(--ring)] [&::-webkit-details-marker]:hidden`}>
        {pill}
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 opacity-70 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="absolute right-0 top-full z-20 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-sm shadow-[var(--shadow-card)]">
        <p className="text-[13px] text-[var(--color-muted)]">{printerName}</p>
        {status.details.length > 0 && (
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[var(--color-text)]">
            {status.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
        {status.adminNotes.length > 0 && (
          <div className="mt-3">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-[var(--color-faint)]">For admins</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[var(--color-text-2)]">
              {status.adminNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        )}
        {status.trays.length > 0 && (
          <div className="mt-3">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-[var(--color-faint)]">Paper trays</p>
            <TrayList trays={status.trays} />
          </div>
        )}
      </div>
    </details>
  );
}
