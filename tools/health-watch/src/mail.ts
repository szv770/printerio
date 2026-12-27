// The words of the emails. One per problem and one short "Solved"; more than COMBINE_OVER at once become one.
import { FAILURE_KINDS } from "../../../apps/web/lib/job-failure.ts";
import { zoneOr } from "./hours.ts";
import type { DecidedBy, Facts, Kind } from "./rules.ts";

export const COMBINE_OVER = 5;

/** One row of watch.mail_due(). */
export interface Due {
  id: string;
  school: string;
  school_id: string;
  timezone: string;
  kind: Kind;
  decided_by: DecidedBy;
  developer_chance: number | null;
  facts: Facts;
  opened_at: string;
  solved_at: string | null;
}

export interface Mail {
  subject: string;
  text: string;
  /** The problems this mail tells; each is marked after it is sent. */
  marks: { id: string; solved: boolean }[];
}

const TITLES: Record<Kind, string> = {
  server_offline: "print server offline",
  server_restarting: "print server keeps restarting",
  update_failed: "website update failed",
  jobs_stuck: "print jobs are stuck",
  jobs_failing: "print jobs keep failing",
  printer: "printer needs attention",
};

/** A school's name goes into the subject: no control or invisible characters, one line, not endless. */
export function cleanName(name: string): string {
  return name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/ +/g, " ").trim().slice(0, 80) || "A school";
}

export function when(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zoneOr(timezone),
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

const n = (v: unknown) => (typeof v === "number" ? v : 0);
const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

export function seen(d: Due): string {
  const f = d.facts;
  if (d.kind === "server_offline") return "The school's print server has not been in touch for over 30 minutes. It may be switched off or off the internet.";
  if (d.kind === "server_restarting") return `The print computer restarted or went silent during ${many(n(f.restarts), "print job")} in 3 hours.`;
  if (d.kind === "update_failed") return f.state === "failed" ? "The last website update failed." : "A website update started over 30 minutes ago and has not finished.";
  if (d.kind === "jobs_stuck") return `${many(n(f.stuck), "print job has", "print jobs have")} not moved for over 30 minutes, while the print server is on.`;
  if (d.kind === "printer") return "A printer needs attention.";
  const kinds = Object.entries((f.kinds ?? {}) as Record<string, number>)
    .filter(([key]) => key in FAILURE_KINDS)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `  ${count} x ${FAILURE_KINDS[key as keyof typeof FAILURE_KINDS]}`);
  return [`${many(n(f.failed), "print job")} failed in 3 hours (${n(f.printed)} printed).`, ...kinds].join("\n");
}

export function decided(d: Due): string {
  if (d.decided_by === "rule") return "Printio's rules";
  if (d.decided_by === "jev" && d.developer_chance !== null) return `Jev, ${Math.round(d.developer_chance * 100)}% sure a developer is needed`;
  return "Not clear, so you are told to be safe";
}

const started = (d: Due) => (d.kind === "server_offline" && typeof d.facts.last_seen_at === "string" ? d.facts.last_seen_at : d.opened_at);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Anything that is not a plain id never becomes part of an address. */
const link = (d: Due, dashboard: string) => `${dashboard}/platform${UUID.test(d.school_id) ? `/schools/${d.school_id}` : ""}`;

function body(d: Due): string {
  const school = cleanName(d.school);
  if (d.solved_at) {
    return `Solved at ${school}: ${TITLES[d.kind]}.\nIt started ${when(started(d), d.timezone)} and was solved ${when(d.solved_at, d.timezone)}.`;
  }
  return [
    `${school}: ${TITLES[d.kind]}.`,
    `Since: ${when(started(d), d.timezone)}`,
    `What was seen: ${seen(d)}`,
    `Who decided: ${decided(d)}`,
  ].join("\n");
}

export function compose(due: Due[], dashboard: string): Mail[] {
  const mark = (d: Due) => ({ id: d.id, solved: !!d.solved_at });
  if (due.length > COMBINE_OVER) {
    const open = due.filter((d) => !d.solved_at).length;
    const subject = open ? `Printio: ${many(open, "thing")} to look at` : `Printio: ${due.length} problems solved`;
    return [{ subject, text: `${due.map(body).join("\n\n---\n\n")}\n\n${dashboard}/platform`, marks: due.map(mark) }];
  }
  return due.map((d) => ({
    subject: `Printio: ${cleanName(d.school)}: ${d.solved_at ? "Solved, " : ""}${TITLES[d.kind]}`,
    text: `${body(d)}\n${link(d, dashboard)}`,
    marks: [mark(d)],
  }));
}
