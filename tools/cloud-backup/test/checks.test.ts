import assert from "node:assert/strict";
import { test } from "node:test";
import { EXPECTED_TABLES, findProblems, isStale, parseManifest, type LastGood } from "../src/checks.ts";

const tables = () => Object.fromEntries(EXPECTED_TABLES.map((t) => [t, 100]));
const manifest = (t: Record<string, number> = tables()) => ({ server_version: "17.6", restore_tested: true, restore_error: "", tables: t });
const last: LastGood = { at: "2026-01-01T07:17:00Z", key: "daily/x", bytes: 1_000_000, tables: { ...tables(), "public.printers": 3 } };

test("a normal night has no problems", () => {
  assert.deepEqual(findProblems(manifest({ ...tables(), "public.printers": 3 }), 990_000, last), []);
});

test("a missing table, an empty table and a tiny file are reported", () => {
  const t = tables();
  delete t["auth.identities"];
  t["auth.users"] = 0;
  assert.deepEqual(findProblems(manifest(t), 10, null), [
    "table auth.identities is missing",
    "table auth.users has no rows",
    "file is only 10 bytes",
  ]);
});

test("shrinking against the last good copy is reported", () => {
  const t = { ...tables(), "public.profiles": 10 };
  assert.deepEqual(findProblems(manifest(t), 400_000, last), [
    "file shrank from 1000000 to 400000 bytes",
    "table public.printers disappeared",
    "table public.profiles went from 100 to 10 rows",
  ]);
});

test("a failed restore test is reported", () => {
  const failed = { ...manifest(), restore_tested: false, restore_error: "ERROR: role ... does not exist" };
  assert.deepEqual(findProblems(failed, 990_000, null), ["the restore test failed: ERROR: role ... does not exist"]);
});

test("stale after 26 hours, or when there never was a copy", () => {
  assert.equal(isStale(null, new Date()), true);
  assert.equal(isStale(last, new Date("2026-01-01T13:17:00Z")), false);
  assert.equal(isStale(last, new Date("2026-01-02T13:17:00Z")), true);
});

test("the manifest is read from stderr; none is an error", () => {
  assert.deepEqual(parseManifest('NOTICE x\nMANIFEST {"server_version":"17","tables":{"a.b":1}}\n').tables, { "a.b": 1 });
  assert.throws(() => parseManifest("boom"));
});
