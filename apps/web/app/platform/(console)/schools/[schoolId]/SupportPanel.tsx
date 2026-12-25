import { CheckCircle2, Circle } from "lucide-react";
import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import { QuickAssistGuide } from "@/components/support/QuickAssistGuide";
import { Card, Field, Select, StatusDot, Textarea } from "@/components/ui";
import type { SetupStep } from "@/lib/platform/setup-progress";
import type { SupportTech } from "@/lib/platform/support-data";
import { routes } from "@/lib/routes";
import { covers, LEVEL_INFO, SUGGESTED_LEVEL, SUPPORT_LEVELS, timeLeft, type SupportLevel } from "@/lib/support/levels";
import { requestAccessAction } from "./request/actions";
import { SupportForm } from "./support/SupportForm";
import { SupportTechView } from "./support/SupportTechView";

interface Asking {
  /** The request still waiting for the school's answer. */
  asked: { at: string; level: SupportLevel } | null;
  /** When the school said no to the latest one. */
  declinedAt: string | null;
}

export type SupportStatus =
  /** A role that can never use support access (Secretary). */
  | { state: "not-you" }
  | { state: "needs-update" }
  | { state: "error" }
  /** The school turned Look only off and has allowed nothing. */
  | ({ state: "off" } & Asking)
  /** expiresAt null: only the school's Look only switch, no end time. */
  | ({ state: "on"; level: SupportLevel; expiresAt: string | null; tech: SupportTech | null } & Asking);

export function SetupProgress({ steps }: { steps: SetupStep[] | null }) {
  return (
    <Card>
      <h2 className="text-base font-semibold">Setup progress</h2>
      {!steps ? (
        <p className="mt-1 text-sm text-[var(--color-muted)]">Could not be read. Try again in a minute.</p>
      ) : (
        <>
          <p className="text-sm text-[var(--color-muted)]">
            {steps.filter((s) => s.done).length} of {steps.length} done
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {steps.map((s) => (
              <li key={s.label} className="flex items-center gap-2 text-sm">
                {s.done ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" aria-hidden="true" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-[var(--color-muted)]" aria-hidden="true" />
                )}
                <span className={s.done ? "" : "text-[var(--color-muted)]"}>{s.label}</span>
                <span className="sr-only">{s.done ? "done" : "not yet"}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** Support access on the team's side of a school's page. */
export function SupportPanel({ schoolId, status, now }: { schoolId: string; status: SupportStatus; now: Date }) {
  return (
    <section className="flex flex-col gap-3">
      <Card>
        <h2 className="text-base font-semibold">Support access</h2>
        {status.state === "not-you" && <p className="mt-1 text-sm">Only the Owner and Developers can use support access.</p>}
        {status.state === "needs-update" && <p className="mt-1 text-sm">The database needs migration 0067_support_access.sql first.</p>}
        {status.state === "error" && <p className="mt-1 text-sm">Access could not be checked. Try again in a minute.</p>}
        {status.state === "off" && (
          <p className="mt-1 text-sm">
            <StatusDot tone="neutral">The school turned Look only off. Only their admin can let you in.</StatusDot>
          </p>
        )}
        {status.state === "on" && (
          <>
            <p className="mt-1 text-sm">
              <StatusDot tone="success">
                {LEVEL_INFO[status.level].name}
                {status.expiresAt ? `: ${timeLeft(status.expiresAt, now)} left` : ": on until the school turns it off"}
              </StatusDot>
            </p>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              {status.expiresAt && (
                <>
                  Until <LocalTime iso={status.expiresAt} />.{" "}
                </>
              )}
              You can: {LEVEL_INFO[status.level].can.replace(/your/g, "their")} Everything you look at or change is written where their admin can read it.
            </p>
            {covers(status.level, "full") && (
              <p className="mt-3 text-sm">
                {/* A plain link: opening this page is recorded, so it must not be loaded ahead of a click. */}
                <a className="font-medium text-[var(--color-primary)] underline" href={routes.platformSupportPeople(schoolId)}>
                  People, job list and documents
                </a>
              </p>
            )}
          </>
        )}
        {(status.state === "off" || status.state === "on") && <Ask schoolId={schoolId} status={status} />}
      </Card>
      {status.state === "on" &&
        (status.tech ? (
          <SupportTechView schoolId={schoolId} tech={status.tech} canFix={covers(status.level, "fix")} />
        ) : (
          <Card>
            <p className="text-sm">The details could not be loaded (nothing is shown unless it can be written to the school&apos;s record). Try again in a minute.</p>
          </Card>
        ))}
      <QuickAssistGuide side="team" />
    </section>
  );
}

/** Asking for more than what there is now. Asking gives nothing. */
function Ask({ schoolId, status }: { schoolId: string; status: Extract<SupportStatus, { state: "off" | "on" }> }) {
  const levels = SUPPORT_LEVELS.filter((l) => (status.state === "on" ? !covers(status.level, l) : true));
  if (status.asked) {
    return (
      <p className="mt-2 text-sm text-[var(--color-muted)]">
        Asked for {LEVEL_INFO[status.asked.level].name}, <LocalTime iso={status.asked.at} />. Waiting for the school&apos;s admin to answer.
      </p>
    );
  }
  if (levels.length === 0) return null;
  return (
    <>
      {status.declinedAt && (
        <p className="mt-2 text-sm font-medium">
          The school declined your last request (<LocalTime iso={status.declinedAt} />).
        </p>
      )}
      <SupportForm action={requestAccessAction.bind(null, schoolId)} submit="Request access" variant="primary" className="mt-3">
        <Field label="What you need" htmlFor="level">
          <Select id="level" name="level" defaultValue={levels.includes(SUGGESTED_LEVEL) ? SUGGESTED_LEVEL : levels[0]}>
            {levels.map((l) => (
              <option key={l} value={l}>
                {LEVEL_INFO[l].name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Why (the school's admin reads this)" htmlFor="reason">
          <Textarea id="reason" name="reason" rows={2} minLength={3} maxLength={300} required />
        </Field>
      </SupportForm>
    </>
  );
}
