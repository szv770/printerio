// One look: snapshot, rules, Jev, report and solve, mail, finish. Everything outside (database, mail, Jev) is passed
// in, so this runs in tests too. Nothing here logs a name or an error text: only counts come out.
import { maySend, zoneOr } from "./hours.ts";
import { judge } from "./jev.ts";
import { compose, when, type Due, type Mail } from "./mail.ts";
import { evaluate, type School } from "./rules.ts";

export interface Db {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, any>[] }>;
  end(): Promise<void>;
}
/** What is remembered between looks about reaching the database. */
export interface Reach {
  fails: number;
  since: string;
  told: boolean;
}
export interface Deps {
  connect: () => Promise<Db>;
  send: (subject: string, text: string) => Promise<void>;
  reach: { get(): Promise<Reach | undefined>; put(value: Reach): Promise<void>; delete(): Promise<void> };
  jevKey: string | undefined;
  jevUrl?: string;
  dashboard: string;
  fetch?: typeof fetch;
}
export interface Counts {
  database: "ok" | "unreachable";
  schools: number;
  schoolsFailed: number;
  reported: number;
  solved: number;
  asked: number;
  owed: number;
  held: number;
  sent: number;
  sendFailed: number;
}

export const UNREACHABLE_AFTER = 3;

const one = async (db: Db, sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows[0]?.r;

/** now: when this look runs (rules); clock: the time that decides whether mail may go out. The same, except in tests. */
export async function look(deps: Deps, now: number, clock: number = now): Promise<Counts> {
  const counts: Counts = { database: "ok", schools: 0, schoolsFailed: 0, reported: 0, solved: 0, asked: 0, owed: 0, held: 0, sent: 0, sendFailed: 0 };
  let db: Db | undefined;
  try {
    let schools: School[];
    try {
      db = await deps.connect();
      schools = (await one(db, "select watch.snapshot() as r")) as School[];
    } catch {
      counts.database = "unreachable";
      await unreachable(deps, now, clock, counts);
      return counts;
    }
    await reachable(deps, clock, counts);
    const database = db;

    counts.schools = schools.length;
    for (const school of schools) {
      try {
        const outcome = evaluate(school, now);
        for (const r of outcome.report) {
          let { verdict, facts } = r;
          if (!verdict) {
            counts.asked++;
            verdict = await judge(r.kind, facts, {
              key: deps.jevKey,
              url: deps.jevUrl,
              fetch: deps.fetch,
              take: (limit) => one(database, "select watch.jev_take($1) as r", [limit]),
              done: (tokens, ok) => one(database, "select watch.jev_done($1, $2) as r", [tokens, ok]),
            });
            facts = { ...facts, judged_at: new Date(now).toISOString(), judged_count: facts.count };
          }
          await database.query("select watch.report($1, $2, $3, $4, $5, $6)", [
            school.id, r.kind, verdict.audience, verdict.decidedBy, verdict.chance, JSON.stringify(facts),
          ]);
          counts.reported++;
        }
        for (const id of outcome.solve) {
          await database.query("select watch.solve($1)", [id]);
          counts.solved++;
        }
      } catch {
        counts.schoolsFailed++;
      }
    }

    const due = (await one(database, "select watch.mail_due() as r")) as Due[];
    counts.owed = due.length;
    const now_ok = due.filter((d) => maySend(clock, d.timezone));
    counts.held = due.length - now_ok.length;
    for (const mail of compose(now_ok, deps.dashboard)) await deliver(deps, database, mail, counts);
    await database.query("select watch.finish()");
    return counts;
  } finally {
    await db?.end().catch(() => {});
  }
}

async function deliver(deps: Deps, db: Db, mail: Mail, counts: Counts): Promise<void> {
  try {
    await deps.send(mail.subject, mail.text);
  } catch {
    counts.sendFailed++; // not marked, so it is tried again at the next look
    return;
  }
  counts.sent++;
  for (const m of mail.marks) await db.query("select watch.mailed($1, $2)", [m.id, m.solved]);
}

async function unreachable(deps: Deps, now: number, clock: number, counts: Counts): Promise<void> {
  const reach = (await deps.reach.get()) ?? { fails: 0, since: new Date(now).toISOString(), told: false };
  reach.fails++;
  if (!reach.told && reach.fails >= UNREACHABLE_AFTER && maySend(clock, zoneOr(null))) {
    try {
      await deps.send(
        "Printio: the watcher cannot reach the database",
        `Printio's watcher cannot reach the database, since ${when(reach.since, zoneOr(null))}.\nUntil it can, no school is being checked.\nLook at Supabase: the project may be paused or down.\n${deps.dashboard}/platform`,
      );
      reach.told = true;
      counts.sent++;
    } catch {
      counts.sendFailed++;
    }
  }
  await deps.reach.put(reach);
}

async function reachable(deps: Deps, clock: number, counts: Counts): Promise<void> {
  const reach = await deps.reach.get();
  if (!reach) return;
  if (reach.told) {
    if (!maySend(clock, zoneOr(null))) return void (await deps.reach.put({ ...reach, fails: 0 }));
    try {
      await deps.send("Printio: Solved, the watcher reaches the database again", "Printio's watcher reaches the database again. Schools are being checked.");
      counts.sent++;
    } catch {
      counts.sendFailed++;
      return;
    }
  }
  await deps.reach.delete();
}
