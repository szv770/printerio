import Link from "next/link";
import { ArrowLeft, Building2, ChevronRight } from "lucide-react";
import { LATEST_AGENT_VERSION } from "@printio/shared";
import { Badge, Card, EmptyState, PageHeader, StatusDot } from "@/components/ui";
import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import { timeAgo } from "@/lib/home/format";
import { routes } from "@/lib/routes";
import type { Level } from "@/lib/platform/health";
import type { SchoolDetail, SchoolRow, WebUpdate } from "@/lib/platform/status";
import type { WatchState } from "@/lib/platform/warnings";
import { jevText, WATCHER_LATE_MS } from "@/lib/health/warnings";

/** What the two dashboard pages show. Plain components: the data is prepared (and made safe) in lib/platform/status.ts. */

const LEVEL = {
  red: { tone: "danger", word: "Problem" },
  yellow: { tone: "warning", word: "Check" },
  green: { tone: "success", word: "All good" },
} as const;

function LevelBadge({ level }: { level: Level }) {
  return <Badge tone={LEVEL[level].tone}>{LEVEL[level].word}</Badge>;
}

const UPDATE_WORDS = { done: "Worked", failed: "Failed", building: "Running" } as const;

function updateText(u: WebUpdate | null, now: Date): string {
  return u ? `${UPDATE_WORDS[u.state]}${u.at ? `, ${timeAgo(u.at, now)}` : ""}` : "None reported";
}

function Fact({ label, value, bad = false }: { label: string; value: string | number; bad?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--color-muted)]">{label}</dt>
      <dd className={`break-words font-medium ${bad ? "text-[var(--color-danger-ink)]" : ""}`}>{value}</dd>
    </div>
  );
}

/** Is the early-warning watcher itself alive? */
function Watcher({ watch, now }: { watch: WatchState; now: Date }) {
  if (watch.state === "off") return <p className="mb-4 text-sm text-[var(--color-muted)]">Early warnings are not switched on yet.</p>;
  if (watch.state === "error") return <p className="mb-4 text-sm text-[var(--color-muted)]">The watcher&apos;s state could not be read.</p>;
  const late = !watch.lastRunAt || now.getTime() - Date.parse(watch.lastRunAt) > WATCHER_LATE_MS;
  return (
    <div className="mb-4 text-sm">
      {late ? (
        <p role="alert" className="rounded-[var(--radius-control)] border border-[var(--color-danger)] px-3 py-2 font-medium text-[var(--color-danger-ink)]">
          <span className="inline-block">
            {watch.lastRunAt ? (
              <>
                The watcher has not looked since <LocalTime iso={watch.lastRunAt} />.
              </>
            ) : (
              "The watcher has not looked yet."
            )}
          </span>{" "}
          <span className="inline-block">No early warnings until it does.</span>
        </p>
      ) : (
        <StatusDot tone="success">Watcher: checked {timeAgo(watch.lastRunAt!, now)}</StatusDot>
      )}
      <p className="mt-1 text-xs text-[var(--color-muted)]">{jevText(watch.jev)}</p>
    </div>
  );
}

export function SchoolsView({
  schools,
  now,
  waiting = 0,
  paused = [],
  watch,
  warnings = {},
}: {
  schools: SchoolRow[];
  now: Date;
  waiting?: number;
  paused?: string[];
  watch?: WatchState;
  /** Per school id: open early warnings that are for the team. */
  warnings?: Record<string, string[]>;
}) {
  const count = (level: Level) => schools.filter((s) => s.health.level === level).length;
  return (
    <div>
      <PageHeader title="All schools" description="Schools with trouble are first. Open a school to see its print servers and printers." />
      {watch && <Watcher watch={watch} now={now} />}
      {waiting > 0 && (
        <Link href={routes.platformApplications} className="mb-4 block">
          <Card className="flex items-center justify-between gap-3 border-[var(--color-primary)]">
            <span className="font-medium">{waiting === 1 ? "1 school is waiting for an answer" : `${waiting} schools are waiting for an answer`}</span>
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Card>
        </Link>
      )}
      {schools.length === 0 ? (
        <EmptyState icon={Building2} message="No schools yet." />
      ) : (
        <>
          <p className="mb-4 flex flex-wrap gap-x-4 gap-y-1">
            <StatusDot tone="danger">{count("red")} with a problem</StatusDot>
            <StatusDot tone="warning">{count("yellow")} to check</StatusDot>
            <StatusDot tone="success">{count("green")} all good</StatusDot>
          </p>
          <ul className="flex flex-col gap-3">
            {schools.map((s) => (
              <li key={s.id}>
                <Link href={routes.platformSchool(s.id)} className="block">
                  <Card className="hover:border-[var(--color-primary)]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="break-words font-semibold">{s.name}</h2>
                        <p className="mt-0.5 text-sm">{s.health.reasons[0]}</p>
                        {s.health.reasons.length > 1 && <p className="text-sm text-[var(--color-muted)]">Also: {s.health.reasons.slice(1).join(". ")}</p>}
                        {warnings[s.id] && (
                          <p className="mt-1 text-sm font-medium text-[var(--color-danger-ink)]">Early warning: {warnings[s.id]!.join(", ").toLowerCase()}</p>
                        )}
                      </div>
                      <span className="flex shrink-0 items-center gap-1">
                        {paused.includes(s.id) && <Badge tone="warning">Paused</Badge>}
                        <LevelBadge level={s.health.level} />
                        <ChevronRight className="h-4 w-4 text-[var(--color-muted)]" aria-hidden="true" />
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4">
                      <Fact
                        label="Print server"
                        value={
                          s.servers.total === 0
                            ? "None yet"
                            : s.servers.online === s.servers.total
                              ? s.servers.total === 1 ? "Online" : `All ${s.servers.total} online`
                              : s.servers.online > 0
                                ? `${s.servers.online} of ${s.servers.total} online`
                                : s.servers.lastSeenAt ? `Last seen ${timeAgo(s.servers.lastSeenAt, now)}` : "Never connected"
                        }
                        bad={s.servers.total > 0 && s.servers.online === 0}
                      />
                      <Fact label="Version" value={`${s.versions.join(", ") || "Not known"}${s.updateNeeded ? " (update needed)" : ""}`} />
                      <Fact label="Printers with trouble" value={`${s.printerProblems} of ${s.printers}`} />
                      <Fact label="Last website update" value={updateText(s.lastWebUpdate, now)} bad={s.lastWebUpdate?.state === "failed"} />
                      <Fact label="Jobs stuck now" value={s.stuck} bad={s.stuck > 0} />
                      <Fact label="Jobs failed today" value={s.failedToday} bad={s.failedToday > 0} />
                      <Fact label="Jobs, 30 days" value={s.jobs30d} />
                      <Fact label="People" value={s.members} />
                    </dl>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** `warnings`: the early warnings section, placed before the details. */
export function SchoolView({ school, now, warnings }: { school: SchoolDetail; now: Date; warnings?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href={routes.platform} className="mb-2 inline-flex items-center gap-1 py-1 text-sm text-[var(--color-muted)]">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All schools
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-2xl font-semibold">{school.name}</h1>
          <LevelBadge level={school.health.level} />
        </div>
        <ul className="mt-2 text-sm">
          {school.health.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          {school.jobs30d} jobs in 30 days, {school.failedToday} failed today, {school.stuck} stuck, {school.members} people. Newest print server version:{" "}
          {LATEST_AGENT_VERSION}. Your visit is recorded.
        </p>
      </div>

      {warnings}

      <section>
        <h2 className="mb-2 text-base font-semibold">Print servers</h2>
        {school.servers.length === 0 && <p className="text-sm text-[var(--color-muted)]">None set up yet.</p>}
        <ul className="grid gap-3 lg:grid-cols-2">
          {school.servers.map((s) => (
            <li key={s.id}>
              <Card>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="min-w-0 break-words font-medium">{s.name}</h3>
                  <StatusDot tone={s.disabled ? "neutral" : s.online ? "success" : "danger"}>
                    {s.disabled ? "Turned off" : s.online ? (s.paused ? "Paused" : "Online") : "Offline"}
                  </StatusDot>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <Fact label="Last seen" value={s.lastSeenAt ? timeAgo(s.lastSeenAt, now) : "Never"} />
                  <Fact label="Version" value={`${s.version ?? "Not known"}${s.updateNeeded ? " (update needed)" : ""}`} />
                  <Fact label="Last website update" value={updateText(s.webUpdate, now)} bad={s.webUpdate?.state === "failed"} />
                </dl>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">Printers</h2>
        {school.printers.length === 0 && <p className="text-sm text-[var(--color-muted)]">None set up yet.</p>}
        <ul className="grid gap-3 lg:grid-cols-2">
          {school.printers.map((p) => (
            <li key={p.id}>
              <Card>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="break-words font-medium">{p.name}</h3>
                    {p.model && <p className="text-xs text-[var(--color-muted)]">{p.model}</p>}
                  </div>
                  <StatusDot tone={p.state === "Ready" ? "success" : p.state === "Problem" ? "danger" : "neutral"}>{p.state}</StatusDot>
                </div>
                {p.troubles.length > 0 && <p className="mt-2 text-sm">{p.troubles.join(". ")}</p>}
                <p className="mt-2 text-xs text-[var(--color-muted)]">{p.lastReportAt ? `Reported ${timeAgo(p.lastReportAt, now)}` : "No report yet"}</p>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-1 text-base font-semibold">Recent problems</h2>
        <p className="mb-2 text-xs text-[var(--color-muted)]">The last 14 days, newest first. Never which document or whose it was.</p>
        {school.problems.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">None.</p>
        ) : (
          <Card>
            <ul className="divide-y divide-[var(--color-border)]">
              {school.problems.map((p, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2 text-sm first:pt-0 last:pb-0">
                  <span className="min-w-0">
                    {p.kind}
                    {p.printer && <span className="text-[var(--color-muted)]"> - {p.printer}</span>}
                  </span>
                  <span className="text-[var(--color-muted)]">
                    <LocalTime iso={p.at} />
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}

/** Shown instead of a page when the data cannot be read. Never the database's own words. */
export function ReadProblem({ state }: { state: "needs-update" | "error" }) {
  return (
    <Card>
      <p className="font-medium">{state === "needs-update" ? "The database needs an update first" : "This page could not be loaded"}</p>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        {state === "needs-update"
          ? "Apply migration 0066_platform_team_and_school_status.sql to the database, then reload."
          : "Try again in a minute. The details are in the website's log."}
      </p>
    </Card>
  );
}
