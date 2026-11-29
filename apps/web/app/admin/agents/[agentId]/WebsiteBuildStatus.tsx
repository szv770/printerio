import { CircleCheck, Globe, TriangleAlert, X } from "lucide-react";
import { Spinner } from "@/components/ui";
import type { WebUpdateView } from "@/lib/web-update-status";

const TONE: Record<WebUpdateView["tone"], { box: string; icon: string }> = {
  primary: { box: "border-[var(--color-primary)]/25 bg-[var(--color-primary-soft)]", icon: "text-[var(--color-primary)]" },
  success: { box: "border-[var(--color-success)]/25 bg-[var(--color-success-soft)]", icon: "text-[var(--color-success)]" },
  warning: { box: "border-[var(--color-warning)]/25 bg-[var(--color-warning-soft)]", icon: "text-[var(--color-warning)]" },
  danger: { box: "border-[var(--color-danger)]/25 bg-[var(--color-danger-soft)]", icon: "text-[var(--color-danger)]" },
};

function StatusIcon({ tone }: { tone: WebUpdateView["tone"] }) {
  const cls = `mt-0.5 h-4 w-4 shrink-0 ${TONE[tone].icon}`;
  if (tone === "primary") return <Spinner className={cls} />;
  if (tone === "success") return <CircleCheck className={cls} aria-hidden="true" />;
  if (tone === "danger") return <X className={cls} aria-hidden="true" />;
  return <TriangleAlert className={cls} aria-hidden="true" />;
}

/**
 * INTERIM (delete when the website moves to Cloudflare): the last thing the print server said about rebuilding the
 * website on its PC (agents.web_update_status). Not tied to any one update press: whoever opens the page sees it.
 */
export function WebsiteBuildStatus({ view }: { view: WebUpdateView }) {
  return (
    <div role="status" className={`flex items-start gap-2.5 rounded-[var(--radius-card)] border px-4 py-3 text-sm ${TONE[view.tone].box}`}>
      <StatusIcon tone={view.tone} />
      <div className="min-w-0">
        <p className="font-medium text-[var(--color-text)]">
          <Globe className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-[var(--color-muted)]" aria-hidden="true" />
          {view.title}
          {view.when && <span className="font-normal text-[var(--color-muted)]"> · {view.when}</span>}
        </p>
        {view.message && <p className="mt-0.5 break-words text-[var(--color-text-2)]">{view.message}</p>}
      </div>
    </div>
  );
}
