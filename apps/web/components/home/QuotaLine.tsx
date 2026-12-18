import type { QuotaCardData } from "@/lib/home/teacher-home";

/** One quiet line under the Print button: how much of this month's allowance is left. Only when a limit applies. */
export function QuotaLine({ quota }: { quota: QuotaCardData }) {
  const low = quota.percentLeft <= 10;
  return (
    <div className="mb-6" data-tour="home-quota">
      <p className="flex items-baseline justify-between text-[13px]">
        <span className="text-[var(--color-muted)]">{quota.label}</span>
        <span className={`font-semibold tabular-nums ${low ? "text-[var(--color-warning-ink)]" : ""}`}>{quota.remaining.toLocaleString("en-US")}</span>
      </p>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--color-surface-2)]" role="img" aria-label={`${quota.percentLeft}% of your allowance left`}>
        <div className={`h-full rounded-full ${low ? "bg-[var(--ink-y)]" : "bg-[var(--ink-c)]"}`} style={{ width: `${quota.percentLeft}%` }} />
      </div>
    </div>
  );
}
