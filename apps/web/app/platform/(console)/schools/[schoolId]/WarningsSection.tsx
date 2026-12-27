import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import { Badge, Card } from "@/components/ui";
import type { SchoolWarning, SchoolWarnings } from "@/lib/platform/warnings";
import { takeWarningAction } from "./support/warnings/actions";
import { SupportForm } from "./support/SupportForm";

/** "Early warnings" on a school's page. canTake: Owner or Developer with access (the action checks again). */
export function WarningsSection({ schoolId, warnings, canTake }: { schoolId: string; warnings: SchoolWarnings; canTake: boolean }) {
  // Not switched on yet, or the school turned Look only off.
  if (warnings.state === "off" || warnings.state === "hidden") return null;
  return (
    <section aria-labelledby="warnings">
      <h2 id="warnings" className="mb-2 text-base font-semibold">
        Early warnings
      </h2>
      {warnings.state === "error" ? (
        <p className="text-sm text-[var(--color-muted)]">Could not be read. Try again in a minute.</p>
      ) : warnings.open.length + warnings.solved.length === 0 ? (
        <p className="text-sm text-[var(--color-muted)]">None open, and none solved in the last 14 days.</p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {[...warnings.open, ...warnings.solved].map((w) => (
            <li key={w.id}>
              <Warning w={w} schoolId={schoolId} canTake={canTake} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Warning({ w, schoolId, canTake }: { w: SchoolWarning; schoolId: string; canTake: boolean }) {
  return (
    <Card className="h-full">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 break-words font-medium">{w.name}</h3>
        <span className="shrink-0">
          {w.closed ? <Badge>Closed</Badge> : w.solvedAt ? <Badge tone="success">Solved</Badge> : <Badge tone={w.team ? "danger" : "warning"}>{w.team ? "For us" : "For the school"}</Badge>}
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        Since <LocalTime iso={w.openedAt} />
        {w.solvedAt && (
          <>
            , {w.closed ? "no longer watched from" : "solved"} <LocalTime iso={w.solvedAt} />
          </>
        )}
      </p>
      {(w.facts.length > 0 || w.lastSeenAt) && (
        <ul className="mt-2 text-sm">
          {w.lastSeenAt && (
            <li>
              Print server last seen <LocalTime iso={w.lastSeenAt} />
            </li>
          )}
          {w.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      <dl className="mt-2 text-sm">
        <dt className="text-xs text-[var(--color-muted)]">Decided by</dt>
        <dd>{w.decidedBy}</dd>
      </dl>
      {w.team && (
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          {w.toldAt ? (
            <>
              The team was emailed <LocalTime iso={w.toldAt} />
            </>
          ) : (
            "No email has gone to the team"
          )}
        </p>
      )}
      {w.taken ? (
        <p className="mt-2 text-sm font-medium">
          {w.taken.by ?? "Somebody"} is on it, since <LocalTime iso={w.taken.at} />
        </p>
      ) : (
        canTake &&
        w.team &&
        !w.solvedAt && (
          <SupportForm action={takeWarningAction.bind(null, schoolId, w.id)} submit="I'm on it" variant="primary" className="mt-3">
            <span className="sr-only">{w.name}</span>
          </SupportForm>
        )
      )}
    </Card>
  );
}
