import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, jevState, verdictFor, type JevDeps } from "../src/jev.ts";
import { evaluate, type School } from "../src/rules.ts";

const answer = (noul: unknown, status = 200) => new Response(JSON.stringify({ answers: { developer: { noul } }, usage: { input_tokens: 321 } }), { status });
function deps(responses: (() => Promise<Response> | Response)[], more: Partial<JevDeps> = {}) {
  const seen = { calls: [] as { url: string; init: RequestInit }[], taken: 0, done: [] as [number, boolean][] };
  const d: JevDeps = {
    key: "test-key",
    take: async (limit) => (assert.equal(limit, 100), seen.taken++, true),
    done: async (tokens, ok) => void seen.done.push([tokens, ok]),
    fetch: (async (url: string, init: RequestInit) => (seen.calls.push({ url, init }), responses.shift()!())) as typeof fetch,
    pauseMs: 1,
    ...more,
  };
  return { d, seen };
}
const facts = { count: 6, failed: 6, printed: 3, kinds: { queue_missing: 6 } };

test("thresholds", () => {
  assert.deepEqual(verdictFor(0.6), { audience: "team", decidedBy: "jev", chance: 0.6 });
  assert.deepEqual(verdictFor(0.3), { audience: "school", decidedBy: "jev", chance: 0.3 });
  assert.deepEqual(verdictFor(0.45), { audience: "team", decidedBy: "unsure", chance: 0.45 });
});

test("the request, and the count before and after", async () => {
  const { d, seen } = deps([() => answer(0.9)]);
  assert.equal((await judge("jobs_failing", facts, d)).audience, "team");
  assert.equal(seen.calls[0]!.url, "https://api.typesafe.ai/v1/systemone");
  assert.equal((seen.calls[0]!.init.headers as Record<string, string>).authorization, "Bearer test-key");
  const body = JSON.parse(seen.calls[0]!.init.body as string);
  assert.equal(body.model, "jev-1.16.0");
  assert.equal(body.questions.developer.type, "noul");
  assert.deepEqual([seen.taken, seen.done], [1, [[321, true]]]);
});

test("nothing from a poisoned school reaches the request", async () => {
  const poison = "POISON";
  const school = {
    id: `${poison}-id`,
    name: `${poison} School`,
    timezone: `${poison}/Zone`,
    servers: [{ status: "active", paused: false, version: `${poison} server`, last_seen_at: new Date(1000).toISOString(), web_state: poison, web_at: poison, name: poison }],
    printers: [{ status: "online", status_code: 10001, last_status_at: null, name: `${poison} printer`, status_detail: poison }],
    failed: Array.from({ length: 6 }, () => ({ at: poison, error: `queue '${poison} Mrs Levi test.pdf' not found ${poison}`, file: poison })),
    printed: 1,
    stuck: 4,
    open: [],
  } as unknown as School;
  const unclear = evaluate(school, 2000).report.filter((r) => !r.verdict);
  assert.deepEqual(unclear.map((r) => r.kind).sort(), ["jobs_failing", "jobs_stuck"]);
  for (const r of unclear) {
    const { d, seen } = deps([() => answer(0.5)]);
    // Also poisoned facts, as if something had slipped into the database.
    await judge(r.kind, { ...r.facts, note: poison, kinds: { ...(r.facts.kinds as object), [poison]: 3, other: poison } }, d);
    assert.doesNotMatch(seen.calls[0]!.init.body as string, /POISON|Levi|\.pdf/);
  }
  assert.deepEqual(Object.keys(jevState("jobs_failing", { kinds: { [poison]: 1 } }).failures_by_kind!), []);
});

test("no key or no allowance: the team, without a call", async () => {
  for (const more of [{ key: undefined }, { take: async () => false }]) {
    const { d, seen } = deps([], more);
    assert.deepEqual(await judge("jobs_failing", facts, d), { audience: "team", decidedBy: "unsure", chance: null });
    assert.deepEqual([seen.calls.length, seen.done.length], [0, 0]);
  }
});

test("errors, bad answers and timeouts: the team, counted as failed", async () => {
  const bad = [() => answer(0.1, 500), () => answer(1.5), () => answer("0.1"), () => new Response("not json"), () => Promise.reject(new Error("down"))];
  for (const response of bad) {
    const { d, seen } = deps([response]);
    assert.equal((await judge("jobs_failing", facts, d)).decidedBy, "unsure");
    assert.equal(seen.done[0]![1], false);
    assert.equal(seen.calls.length, 1);
  }
  const slow = deps([], {
    timeoutMs: 20,
    fetch: ((_u: string, init: RequestInit) =>
      new Promise((_r, reject) => {
        const hold = setTimeout(() => {}, 1000);
        init.signal!.addEventListener("abort", () => (clearTimeout(hold), reject(init.signal!.reason)));
      })) as typeof fetch,
  });
  assert.equal((await judge("jobs_failing", facts, slow.d)).decidedBy, "unsure");
});

test("one retry on 429 and 529, no more", async () => {
  for (const status of [429, 529]) {
    const once = deps([() => answer(0, status), () => answer(0.1)]);
    assert.equal((await judge("jobs_failing", facts, once.d)).audience, "school");
    assert.deepEqual([once.seen.calls.length, once.seen.taken], [2, 1]);
    const twice = deps([() => answer(0, status), () => answer(0, status)]);
    assert.equal((await judge("jobs_failing", facts, twice.d)).decidedBy, "unsure");
    assert.equal(twice.seen.calls.length, 2);
  }
});
