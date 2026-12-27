import "server-only";
import { closedUnwatched, decidedByText, isWarningKind, WARNING_KINDS, warningFacts, WARNINGS, type WarningKind } from "@/lib/health/warnings";
import { logger } from "@/lib/logger";
import { isMissingTable } from "@/lib/school-pause";
import type { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * The Printio team's side of the early warnings (migration 0069). Every object is built field by field
 * (lib/platform/status.ts explains why). A school with Look only off, or a paused one, is left out: the watcher does
 * not look there. A database without 0069 means "not switched on", never an error.
 */
type Db = ReturnType<typeof createServiceRoleClient>;

export type WatchState =
  | { state: "off" }
  | { state: "error" }
  | { state: "ok"; lastRunAt: string | null; jev: { calls: number; failed: number; tokens: number } };

export async function loadWatch(db: Db, now: Date): Promise<WatchState> {
  const { data, error } = await db.from("health_watch").select("last_run_at, jev_day, jev_calls, jev_tokens, jev_failed").maybeSingle();
  if (error) {
    if (isMissingTable(error)) return { state: "off" };
    logger.error("could not read the watcher's state", { code: error.code });
    return { state: "error" };
  }
  // The database counts Jev by its own day, which is UTC.
  const today = data?.jev_day === now.toISOString().slice(0, 10);
  return {
    state: "ok",
    lastRunAt: data?.last_run_at ?? null,
    jev: {
      calls: today ? Number(data.jev_calls) : 0,
      failed: today ? Number(data.jev_failed) : 0,
      tokens: today ? Number(data.jev_tokens) : 0,
    },
  };
}

/** Per school, the names of the open problems that are for the team, worst first. For the list of all schools. */
export async function loadOpenTeamProblems(db: Db, paused: readonly string[]): Promise<Record<string, string[]>> {
  const [problems, off] = await Promise.all([
    db.from("health_problems").select("organization_id, kind").eq("audience", "team").is("solved_at", null).limit(500),
    db.from("support_settings").select("organization_id").eq("look_enabled", false),
  ]);
  if (problems.error || off.error) return {};
  const hidden = new Set([...paused, ...(off.data ?? []).map((r) => r.organization_id)]);
  const kinds: Record<string, WarningKind[]> = {};
  for (const p of problems.data ?? []) {
    if (hidden.has(p.organization_id) || !isWarningKind(p.kind)) continue;
    (kinds[p.organization_id] ??= []).push(p.kind);
  }
  return Object.fromEntries(
    Object.entries(kinds).map(([id, list]) => [
      id,
      list.sort((a, b) => WARNING_KINDS.indexOf(a) - WARNING_KINDS.indexOf(b)).map((k) => WARNINGS[k].name),
    ]),
  );
}

export interface SchoolWarning {
  id: string;
  name: string;
  team: boolean;
  openedAt: string;
  solvedAt: string | null;
  /** Closed because the school stopped being watched, not because anything was fixed. */
  closed: boolean;
  facts: string[];
  lastSeenAt: string | null;
  decidedBy: string;
  toldAt: string | null;
  taken: { at: string; by: string | null } | null;
}

export type SchoolWarnings =
  /** hidden: Look only is off, or the school is paused. */
  | { state: "off" }
  | { state: "hidden" }
  | { state: "error" }
  | { state: "ok"; open: SchoolWarning[]; solved: SchoolWarning[] };

export const SOLVED_DAYS = 14;

export async function loadSchoolWarnings(db: Db, organizationId: string, now: Date): Promise<SchoolWarnings> {
  const since = new Date(now.getTime() - SOLVED_DAYS * 24 * 3600_000).toISOString();
  const { data, error } = await db
    .from("health_problems")
    .select("id, kind, audience, decided_by, developer_chance, facts, opened_at, solved_at, told_at, solved_told_at, taken_at, taken_by")
    .eq("organization_id", organizationId)
    .or(`solved_at.is.null,solved_at.gte.${since}`)
    .order("opened_at", { ascending: false })
    .limit(50);
  if (error) {
    if (isMissingTable(error)) return { state: "off" };
    logger.error("could not read a school's early warnings", { code: error.code });
    return { state: "error" };
  }
  const [look, pause] = await Promise.all([
    db.from("support_settings").select("look_enabled").eq("organization_id", organizationId).maybeSingle(),
    db.from("school_pauses").select("organization_id").eq("organization_id", organizationId).maybeSingle(),
  ]);
  // Not knowing whether the school allows it is a no.
  if (look.error) return { state: "error" };
  if (look.data?.look_enabled === false || pause.data) return { state: "hidden" };

  const rows = (data ?? []).filter((r) => isWarningKind(r.kind));
  const takers = [...new Set(rows.map((r) => r.taken_by).filter((id): id is string => !!id))];
  const people = takers.length ? await db.from("profiles").select("id, display_name").in("id", takers) : null;
  const nameOf = new Map((people?.data ?? []).map((p) => [p.id, p.display_name]));

  const warnings = rows.map((r): SchoolWarning => {
    const facts = warningFacts(r.facts);
    return {
      id: r.id,
      name: WARNINGS[r.kind as WarningKind].name,
      team: r.audience === "team",
      openedAt: r.opened_at,
      solvedAt: r.solved_at,
      closed: closedUnwatched(r),
      facts: facts.lines,
      lastSeenAt: facts.lastSeenAt,
      decidedBy: decidedByText(r.decided_by, r.developer_chance),
      toldAt: r.told_at,
      taken: r.taken_at ? { at: r.taken_at, by: (r.taken_by && nameOf.get(r.taken_by)) || null } : null,
    };
  });
  return {
    state: "ok",
    open: warnings.filter((w) => !w.solvedAt),
    solved: warnings.filter((w) => w.solvedAt).sort((a, b) => (b.solvedAt ?? "").localeCompare(a.solvedAt ?? "")),
  };
}
