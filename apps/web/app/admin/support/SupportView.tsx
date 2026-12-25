import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import { Card, PageHeader, StatusDot } from "@/components/ui";
import { QuickAssistGuide } from "@/components/support/QuickAssistGuide";
import type { HistoryLine } from "@/lib/support/history";
import { LEVEL_INFO, LOOK_NEVER, LOOK_SHOWS, offeredLevels, timeLeft, type SupportLevel } from "@/lib/support/levels";
import { AllowForm, LookSwitch, StopButton } from "./SupportChoices";

export interface SupportPageData {
  lookOn: boolean;
  grant: { level: SupportLevel; expiresAt: string } | null;
  request: { who: string; reason: string; at: string; level: SupportLevel } | null;
  history: HistoryLine[];
}

/** The Look only switch, what is allowed for 24 hours (or the choice to allow it), and what was looked at or changed. */
export function SupportView({ lookOn, grant, request, history, now }: SupportPageData & { now: Date }) {
  // What can be allowed now: more than what they already have.
  const levels = offeredLevels(lookOn, grant?.level ?? null);
  return (
    <div>
      <PageHeader title="Help from Printio" description="What the Printio team can see of your school, and when you let them do more." />
      <div className="flex flex-col gap-4">
        {request && (
          <Card role="status" className="border-[var(--color-primary)]">
            <h2 className="font-semibold">{request.who} is asking to help</h2>
            <p className="mt-1 break-words text-sm">&quot;{request.reason}&quot;</p>
            <p className="mt-1 text-xs text-[var(--color-muted)]">
              Asked for {LEVEL_INFO[request.level].name}, <LocalTime iso={request.at} />. Nothing more happens unless you allow it.
            </p>
          </Card>
        )}

        {grant && (
          <Card className="border-[var(--color-primary)]">
            <StatusDot tone="warning">Access is on: {LEVEL_INFO[grant.level].name}</StatusDot>
            <p className="mt-2 text-xl font-semibold">{timeLeft(grant.expiresAt, now)} left</p>
            <p className="text-sm text-[var(--color-muted)]">
              Ends <LocalTime iso={grant.expiresAt} />, then back to {lookOn ? "Look only" : "nothing"}.
            </p>
            <p className="mt-3 text-sm">
              <strong>They can:</strong> {LEVEL_INFO[grant.level].can}
            </p>
            <p className="mb-4 mt-1 text-sm text-[var(--color-muted)]">
              <strong>They can never:</strong> {LEVEL_INFO[grant.level].never}
            </p>
            <StopButton />
          </Card>
        )}

        <Card>
          <h2 className="text-base font-semibold">Look only</h2>
          <LookSwitch on={lookOn} />
          <p className="mt-1 text-sm">
            <strong>{lookOn ? "They can see:" : "When on, they can see:"}</strong> {LOOK_SHOWS}
          </p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">{LOOK_NEVER}</p>
          <p className="mt-2 text-xs text-[var(--color-muted)]">
            It has no time limit and is on until you turn it off. It lets the team notice printing trouble without asking you first.
          </p>
        </Card>

        {levels.length > 0 && (
          <AllowForm key={levels.join()} levels={levels} asked={request?.level ?? null} heading={grant ? "Allow more, for 24 hours" : "Allow more help, for 24 hours"} />
        )}

        <section>
          <h2 className="mb-2 text-base font-semibold">What was looked at or changed</h2>
          {history.length === 0 ? (
            <p className="text-sm text-[var(--color-muted)]">Nothing yet.</p>
          ) : (
            <Card>
              <ul className="divide-y divide-[var(--color-border)]">
                {history.map((h) => (
                  <li key={h.id} className="py-2 text-sm first:pt-0 last:pb-0">
                    <p className="break-words">
                      {h.what}
                      {h.times > 1 && <span className="text-[var(--color-muted)]"> ({h.times} times)</span>}
                    </p>
                    <p className="text-xs text-[var(--color-muted)]">
                      {h.who}, <LocalTime iso={h.at} />
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p className="mt-2 text-xs text-[var(--color-muted)]">This list cannot be changed or cleared, by you or by the Printio team.</p>
        </section>

        <QuickAssistGuide side="school" />
      </div>
    </div>
  );
}
