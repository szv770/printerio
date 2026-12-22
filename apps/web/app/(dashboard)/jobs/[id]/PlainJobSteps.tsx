import { Check, X } from "lucide-react";
import { plainSteps, type JobProgress, type PlainStepState } from "@/lib/job-progress";

const DOT: Record<PlainStepState, string> = {
  done: "bg-[var(--color-success)] text-white",
  current: "bg-[var(--ink-c)] text-white ring-4 ring-[var(--ink-c)]/20",
  failed: "bg-[var(--ink-m)] text-white",
  upcoming: "border-2 border-[var(--color-border)] bg-[var(--color-surface)]",
  unreachable: "border-2 border-dashed border-[var(--color-border)] bg-[var(--color-surface)]",
};

/**
 * Four plain steps (design plan, "Job progress"): Received, Waiting for the printer, Sent to the printer, Printed.
 * The full seven-stage stepper stays under "Step by step" for anyone who wants it.
 */
export function PlainJobSteps({ progress, waitingDetail }: { progress: JobProgress; waitingDetail?: string | null }) {
  const steps = plainSteps(progress);
  return (
    <ol className="flex flex-col" aria-label="Progress">
      {steps.map((step, i) => {
        const last = i === steps.length - 1;
        const muted = step.state === "upcoming" || step.state === "unreachable";
        return (
          <li key={step.id} className="relative flex min-h-12 gap-3" aria-current={step.state === "current" ? "step" : undefined}>
            {!last && (
              <span
                aria-hidden
                className={`absolute left-[11px] top-6 bottom-0 w-0.5 transition-colors duration-500 ${step.state === "done" ? "bg-[var(--color-success)]" : "bg-[var(--color-border)]"}`}
              />
            )}
            <span
              aria-hidden
              className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors motion-reduce:transition-none ${DOT[step.state]}`}
            >
              {step.state === "done" && <Check className="printio-pop h-3.5 w-3.5" strokeWidth={3} />}
              {step.state === "failed" && <X className="h-3.5 w-3.5" strokeWidth={3} />}
              {step.state === "current" && i + 1}
            </span>
            <span className="pb-3 pt-0.5">
              <span className={`block text-[15px] leading-5 ${muted ? "text-[var(--color-muted)]" : "font-semibold"}`}>
                {step.label}
                <span className="sr-only">
                  {step.state === "done" ? " (done)" : step.state === "current" ? " (now)" : step.state === "failed" ? " (stopped here)" : ""}
                </span>
              </span>
              {step.id === "waiting" && step.state === "current" && waitingDetail && (
                <span data-testid="jobs-ahead" className="block text-sm text-[var(--color-muted)]">
                  {waitingDetail}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
