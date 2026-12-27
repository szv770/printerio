import type { AttentionItem } from "@/lib/home/admin-home";
import { FAILURE_KINDS } from "@/lib/job-failure";
import { routes } from "@/lib/routes";

/**
 * THE one place with the words of the early warnings (migration 0069, "Know before they do"), and the pure rules
 * about which of them a page shows. No queries, no JSX. The rows are written by the watcher (tools/health-watch).
 */
export const WARNING_KINDS = ["server_offline", "server_restarting", "jobs_failing", "jobs_stuck", "update_failed", "printer"] as const;
/** Listed worst first: that is the order above. */
export type WarningKind = (typeof WARNING_KINDS)[number];

export const isWarningKind = (value: unknown): value is WarningKind => (WARNING_KINDS as readonly unknown[]).includes(value);

interface Words {
  /** Short name, for the Printio team's pages and the school's record. */
  name: string;
  /** To the school's admin, when the Printio team has to act. */
  team: string;
  /** To the school's admin, when the school has to act: what happened and what to do. */
  school: string;
  solved: string;
  href: string;
  action: string;
  /** Items of "Needs attention" that already say the same thing as the school's sentence. */
  sameAs: readonly AttentionItem["id"][];
  /** The one item a note for the team takes the place of, so the page does not warn twice. */
  replaces?: AttentionItem["id"];
}

export const WARNINGS: Record<WarningKind, Words> = {
  server_offline: {
    name: "Print server offline",
    team: "We noticed your print server is offline.",
    school: "Your print server is offline. Check that the computer is on and connected to the internet.",
    solved: "Solved: your print server is back.",
    href: routes.adminAgents,
    action: "Check",
    sameAs: ["agents"],
    replaces: "agents",
  },
  server_restarting: {
    name: "Print server keeps restarting",
    team: "We noticed your print server keeps restarting.",
    school: "Your print server keeps restarting. Check that nobody is switching the computer off.",
    solved: "Solved: your print server has stopped restarting.",
    href: routes.adminAgents,
    action: "Check",
    sameAs: ["agents"],
  },
  jobs_failing: {
    name: "Many prints failing",
    team: "We noticed many prints are failing.",
    school: "Several prints are failing. Check the printer for paper, toner or a jam.",
    solved: "Solved: prints are working again.",
    href: `${routes.adminJobs}?status=failed`,
    action: "See why",
    sameAs: ["failed"],
    replaces: "failed",
  },
  jobs_stuck: {
    name: "Prints stuck",
    team: "We noticed prints are getting stuck.",
    school: "Some prints are stuck. Check that the printer and the print server are both on.",
    solved: "Solved: prints are no longer stuck.",
    href: routes.adminJobs,
    action: "Look",
    sameAs: ["waiting", "agents", "printers"],
  },
  update_failed: {
    name: "Update failed",
    team: "We noticed an update did not work on your print server.",
    school: "An update did not work on your print server. Open Print servers and try it again.",
    solved: "Solved: the update problem is fixed.",
    href: routes.adminAgents,
    action: "Open",
    sameAs: [],
  },
  printer: {
    name: "Printer needs someone",
    team: "We noticed a problem with a printer.",
    school: "A printer needs someone. Check it for paper, toner, a jam or an open door.",
    solved: "Solved: the printer problem is cleared.",
    href: routes.adminPrinters,
    action: "Check",
    sameAs: ["printers", "waiting"],
    replaces: "printers",
  },
};

/** "told" only when a message really went out; "on it" only when somebody pressed the button. */
export function teamStatus(row: { told_at: string | null; taken_at: string | null }): string {
  if (row.taken_at) return "The Printio team is on it.";
  return row.told_at ? "The Printio team has been told." : "The Printio team will be told.";
}

export interface WarningRow {
  id: string;
  kind: string;
  audience: string;
  opened_at: string;
  last_seen_at: string;
  solved_at: string | null;
  told_at: string | null;
  solved_told_at: string | null;
  taken_at: string | null;
}

export interface AdminNote {
  id: string;
  kind: WarningKind;
  team: boolean;
  text: string;
  /** What the "Needs attention" item this note replaced said, e.g. when the server was last seen. */
  detail: string | null;
  href: string;
  action: string;
}

export interface AdminWarnings {
  notes: AdminNote[];
  solved: { id: string; text: string }[];
  /** "Needs attention" without what the notes above already say. */
  attention: AttentionItem[];
}

/** watch.finish() closes what was open at a school it stopped looking at: both times are the same. Nothing was fixed. */
export const closedUnwatched = (r: { solved_at: string | null; solved_told_at: string | null }): boolean =>
  !!r.solved_at && r.solved_at === r.solved_told_at;

export const MAX_NOTES = 3;
const DAY = 24 * 3600_000;

export function adminWarnings(rows: readonly WarningRow[], attention: AttentionItem[], now: Date): AdminWarnings {
  const nowMs = now.getTime();
  const known = rows.filter((r): r is WarningRow & { kind: WarningKind } => isWarningKind(r.kind));
  // A problem nobody has confirmed for a day is not repeated as if it were happening now: the watcher stopped looking.
  const open = known.filter((r) => !r.solved_at && nowMs - Date.parse(r.last_seen_at) <= DAY);
  const shown = new Set(attention.map((a) => a.id));
  const picked = open
    .filter((r) => r.audience === "team" || !WARNINGS[r.kind].sameAs.some((id) => shown.has(id)))
    .sort((a, b) => WARNING_KINDS.indexOf(a.kind) - WARNING_KINDS.indexOf(b.kind) || b.opened_at.localeCompare(a.opened_at))
    .slice(0, MAX_NOTES);

  const replaced = new Set<string>();
  const notes = picked.map((r): AdminNote => {
    const words = WARNINGS[r.kind];
    const team = r.audience === "team";
    const same = team && words.replaces ? attention.find((a) => a.id === words.replaces) : undefined;
    if (same) replaced.add(same.id);
    return {
      id: r.id,
      kind: r.kind,
      team,
      text: team ? `${words.team} ${teamStatus(r)}` : words.school,
      detail: same?.note || null,
      href: words.href,
      action: words.action,
    };
  });

  const solved = known
    .filter((r) => r.audience === "team" && r.told_at && r.solved_at && !closedUnwatched(r) && nowMs - Date.parse(r.solved_at) <= DAY)
    // Not "solved" while the same trouble is open again.
    .filter((r) => !open.some((o) => o.kind === r.kind))
    .sort((a, b) => (b.solved_at ?? "").localeCompare(a.solved_at ?? ""))
    .filter((r, i, all) => all.findIndex((x) => x.kind === r.kind) === i)
    .slice(0, MAX_NOTES)
    .map((r) => ({ id: r.id, text: WARNINGS[r.kind].solved }));

  return { notes, solved, attention: attention.filter((a) => !replaced.has(a.id)) };
}

const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000 ? v : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface WarningFacts {
  lines: string[];
  lastSeenAt: string | null;
}

/**
 * What the watcher saw, in plain words. Only the keys below (tools/health-watch/src/rules.ts writes them), each with
 * its own shape; anything else is ignored, and nothing from the row is ever printed as it came (a string is only ever
 * compared with a fixed value or looked up in a fixed list).
 */
export function warningFacts(facts: unknown): WarningFacts {
  const f = (typeof facts === "object" && facts !== null && !Array.isArray(facts) ? facts : {}) as Record<string, unknown>;
  const lines: string[] = [];
  const add = (key: string, say: (n: number) => string, showZero = false) => {
    const n = count(f[key]);
    if (n !== null && (n > 0 || showZero)) lines.push(say(n));
  };
  add("servers", (n) => `${plural(n, "print server", "print servers")}, none answering`);
  add("restarts", (n) => `Restarted ${plural(n, "time", "times")} in 3 hours`);
  add("printers", (n) => `${plural(n, "printer", "printers")} in trouble`);
  add("needs_paper", (n) => `${n} out of paper`);
  add("paper_jam", (n) => `${n} with a paper jam`);
  add("cannot_be_reached", (n) => `${n} cannot be reached`);
  add("failed_jobs", (n) => `${plural(n, "print", "prints")} failed because of it`);
  add("failed", (n) => `${plural(n, "print", "prints")} failed in 3 hours`);
  add("printed", (n) => `${plural(n, "print", "prints")} worked in 3 hours`, true);
  add("stuck", (n) => `${plural(n, "print", "prints")} stuck for over 30 minutes`);

  if (typeof f.kinds === "object" && f.kinds !== null && !Array.isArray(f.kinds)) {
    for (const [kind, value] of Object.entries(f.kinds)) {
      const n = count(value);
      if (n && Object.hasOwn(FAILURE_KINDS, kind)) lines.push(`${FAILURE_KINDS[kind as keyof typeof FAILURE_KINDS]} (${n})`);
    }
  }

  if (f.state === "failed") lines.push("The last website update failed");
  if (f.state === "building") lines.push("A website update has not finished");

  const seen = typeof f.last_seen_at === "string" ? Date.parse(f.last_seen_at) : Number.NaN;
  return { lines, lastSeenAt: Number.isNaN(seen) ? null : new Date(seen).toISOString() };
}

export function decidedByText(decidedBy: string, chance: number | string | null): string {
  if (decidedBy === "rule") return "A fixed rule";
  if (decidedBy === "unsure") return "Not clear, so you were told";
  const n = chance === null || chance === "" ? Number.NaN : Number(chance);
  return n >= 0 && n <= 1 ? `Jev: ${Math.round(n * 100)}% that a developer is needed` : "Jev";
}

/** Jev's price, US dollars per million tokens. */
export const JEV_PRICE_PER_MILLION = 0.042;

export function jevText(today: { calls: number; failed: number; tokens: number }): string {
  if (today.calls === 0) return "Jev today: not used.";
  const dollars = (today.tokens * JEV_PRICE_PER_MILLION) / 1_000_000;
  const cost = dollars < 0.01 ? "under 1 cent" : `$${dollars.toFixed(2)}`;
  return `Jev today: ${plural(today.calls, "call", "calls")}, ${today.failed} failed, ${cost}.`;
}

/** The watcher looks every five minutes: this long without a look means something is wrong with it. */
export const WATCHER_LATE_MS = 15 * 60_000;
