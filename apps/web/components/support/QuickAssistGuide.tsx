import { MonitorSmartphone, TriangleAlert } from "lucide-react";
import { Collapsible } from "@/components/ui";
import { MESSAGE_FOR_SCHOOL, QUICK_ASSIST_WARNING, SCHOOL_STEPS, TEAM_STEPS } from "@/lib/support/quick-assist";
import { CopyTextButton } from "./CopyTextButton";

function Steps({ steps }: { steps: readonly string[] }) {
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm">
      {steps.map((s) => (
        <li key={s}>{s}</li>
      ))}
    </ol>
  );
}

/** The same guide for both sides; the team also gets the school's steps as a message to copy. */
export function QuickAssistGuide({ side }: { side: "school" | "team" }) {
  return (
    <Collapsible
      id="screen"
      title="See their screen together"
      summary={side === "school" ? "When the team needs to look at the print server computer with you" : "Windows Quick Assist, step by step"}
      icon={<MonitorSmartphone />}
    >
      <div className="flex flex-col gap-4">
        <p className="flex items-start gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface-2)] p-3 text-sm font-medium">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger)]" aria-hidden="true" />
          <span>{side === "school" ? QUICK_ASSIST_WARNING : "Tell them: only type a code they asked for themselves. Never offer one unasked."}</span>
        </p>
        <p className="text-sm text-[var(--color-muted)]">
          This uses Windows&apos; own Quick Assist, not Printio. Whoever helps sees everything on that screen, so close anything private first.
        </p>
        {side === "school" ? (
          <Steps steps={SCHOOL_STEPS} />
        ) : (
          <>
            <h3 className="text-sm font-semibold">Your side</h3>
            <Steps steps={TEAM_STEPS} />
            <h3 className="text-sm font-semibold">Send this to the school</h3>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-[var(--radius-control)] border border-[var(--color-border)] p-3 font-sans text-sm">
              {MESSAGE_FOR_SCHOOL}
            </pre>
            <div>
              <CopyTextButton text={MESSAGE_FOR_SCHOOL} label="Copy message" />
            </div>
          </>
        )}
      </div>
    </Collapsible>
  );
}
