// Jev (TypeSafe) judges the unclear cases: does a developer need to look? It gets numbers, yes/no and our fixed failure
// kinds, never a school, person, file, printer or server name, and never recorded text.
import { FAILURE_KINDS } from "../../../apps/web/lib/job-failure.ts";
import type { Facts, Kind, Verdict } from "./rules.ts";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
export const DAILY_LIMIT = 100;
export const TIMEOUT_MS = 8000;

const QUESTION = {
  type: "noul",
  instructions:
    "A school prints through our software: a print server program on a PC sends jobs to office printers. Does a software developer need to look at this problem?",
  criteria: {
    true: "The software, its setup or its connection to our cloud is failing, and people at the school cannot fix it at the printer",
    false: "Someone at the school can fix it at the printer or PC: paper, toner, jam, door, power, a cable, or it is a one-off",
  },
};

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

/** Built field by field: whatever else is in the facts is left behind. */
export function jevState(kind: Kind, facts: Facts) {
  const kinds: Record<string, number> = {};
  const seen = (facts.kinds ?? {}) as Record<string, unknown>;
  for (const [key, label] of Object.entries(FAILURE_KINDS)) if (count(seen[key])) kinds[label] = count(seen[key]);
  return {
    problem: kind === "jobs_stuck" ? "Print jobs have not moved for over 30 minutes" : "Print jobs keep failing",
    hours_looked_at: 3,
    print_server_online: true,
    failed_jobs: count(facts.failed),
    printed_jobs: count(facts.printed),
    ...(kind === "jobs_stuck" ? { stuck_jobs: count(facts.stuck) } : { failures_by_kind: kinds }),
  };
}

export function verdictFor(noul: number): Verdict {
  const chance = Math.round(noul * 1000) / 1000;
  if (noul >= 0.6) return { audience: "team", decidedBy: "jev", chance };
  if (noul <= 0.3) return { audience: "school", decidedBy: "jev", chance };
  return { audience: "team", decidedBy: "unsure", chance };
}
const UNSURE: Verdict = { audience: "team", decidedBy: "unsure", chance: null };

export interface JevDeps {
  key: string | undefined;
  url?: string;
  take: (limit: number) => Promise<boolean>;
  done: (tokens: number, ok: boolean) => Promise<void>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  pauseMs?: number;
}

/** Never throws for anything Jev does: no key, no allowance, an error or a strange answer all mean "tell the team". */
export async function judge(kind: Kind, facts: Facts, deps: JevDeps): Promise<Verdict> {
  if (!deps.key || !(await deps.take(DAILY_LIMIT))) return UNSURE;
  const body = JSON.stringify({ model: "jev-1.16.0", state: jevState(kind, facts), questions: { developer: QUESTION } });
  let noul: number | null = null;
  let tokens = 0;
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await (deps.fetch ?? fetch)(deps.url ?? JEV_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${deps.key}`, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
      });
      if ((res.status === 429 || res.status === 529) && attempt === 0) {
        await res.body?.cancel();
        await new Promise((r) => setTimeout(r, deps.pauseMs ?? 1000));
        continue;
      }
      if (!res.ok) break;
      const json = (await res.json()) as { answers?: { developer?: { noul?: unknown } }; usage?: { input_tokens?: unknown } };
      tokens = count(json.usage?.input_tokens);
      const n = json.answers?.developer?.noul;
      if (typeof n === "number" && n >= 0 && n <= 1) noul = n;
      break;
    }
  } catch {
    // timeout, network or bad JSON
  }
  await deps.done(tokens, noul !== null);
  return noul === null ? UNSURE : verdictFor(noul);
}
