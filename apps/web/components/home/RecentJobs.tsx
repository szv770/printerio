import Link from "next/link";
import { JobStatusBadge } from "@/app/(dashboard)/jobs/JobStatusBadge";
import { EmptyState } from "@/components/ui";

export interface RecentJobRow {
  id: string;
  href: string;
  name: string;
  status: string;
  errorMessage?: string | null;
  meta: string;
  /** Set on a finished job the person may send again: opens the Print page filled in. */
  againHref?: string | null;
}

/** Job rows: name, a small line under it, status dot + word. Tap to open; a printed job gets "Print again" instead of its status. */
export function RecentJobs({ jobs, emptyText }: { jobs: RecentJobRow[]; emptyText: string }) {
  if (jobs.length === 0) return <EmptyState message={emptyText} />;
  return (
    <ul className="flex flex-col gap-2">
      {jobs.map((j) => (
        <li
          key={j.id}
          className="flex min-h-16 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] pr-3 shadow-[var(--shadow-xs)] hover:border-[var(--color-border-strong)]"
        >
          <Link
            href={j.href}
            className="flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-[var(--radius-control)] py-3 pl-4 focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-medium">{j.name}</span>
              <span className="block truncate text-xs text-[var(--color-muted)]">{j.meta}</span>
            </span>
            {!j.againHref && (
              <span className="shrink-0">
                <JobStatusBadge status={j.status} errorMessage={j.errorMessage} />
              </span>
            )}
          </Link>
          {j.againHref && (
            <Link
              href={j.againHref}
              className="inline-flex min-h-10 shrink-0 items-center rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-[13.5px] font-semibold hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]"
            >
              Print again
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
