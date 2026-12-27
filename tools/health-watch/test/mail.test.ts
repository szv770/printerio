import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, compose, type Due } from "../src/mail.ts";

const due = (more: Partial<Due> = {}): Due => ({
  id: "p1", school_id: "0b6f0f4e-1111-4222-8333-944455556666", school: "Aspen", timezone: "America/New_York", kind: "server_offline", decided_by: "rule", developer_chance: null,
  facts: { last_seen_at: "2026-12-29T14:00:00Z" }, opened_at: "2026-12-29T14:35:00Z", solved_at: null, ...more,
});
const URL_ = "https://beta.printio.app";

test("one mail per problem, in the school's time", () => {
  const [mail] = compose([due()], URL_);
  assert.equal(mail!.subject, "Printio: Aspen: print server offline");
  assert.match(mail!.text, /Since: Tuesday, December 29 at 9:00 AM EST/);
  assert.match(mail!.text, /Who decided: Printio's rules/);
  assert.ok(mail!.text.endsWith("https://beta.printio.app/platform/schools/0b6f0f4e-1111-4222-8333-944455556666"));
  assert.deepEqual(mail!.marks, [{ id: "p1", solved: false }]);
  for (const school_id of ["../people", "abc", ""]) assert.ok(compose([due({ school_id })], URL_)[0]!.text.endsWith("\nhttps://beta.printio.app/platform"), school_id);
});

test("who decided, and failures in plain words", () => {
  const facts = { failed: 7, printed: 2, kinds: { queue_missing: 6, send: 1, "<script>": 9 } };
  const jev = compose([due({ kind: "jobs_failing", decided_by: "jev", developer_chance: 0.834, facts })], URL_)[0]!;
  assert.match(jev.text, /Jev, 83% sure a developer is needed/);
  assert.match(jev.text, /6 x Printer queue not found on the print computer/);
  assert.doesNotMatch(jev.text, /script/);
  assert.match(compose([due({ decided_by: "unsure", developer_chance: 0.5 })], URL_)[0]!.text, /Not clear, so you are told to be safe/);
});

test("solved", () => {
  const [mail] = compose([due({ solved_at: "2026-12-29T16:00:00Z" })], URL_);
  assert.equal(mail!.subject, "Printio: Aspen: Solved, print server offline");
  assert.deepEqual(mail!.marks, [{ id: "p1", solved: true }]);
});

test("more than five at once become one", () => {
  const rows = (count: number) => Array.from({ length: count }, (_, i) => due({ id: `p${i}`, school: `School ${i}`, solved_at: i ? null : "2026-12-29T16:00:00Z" }));
  assert.equal(compose(rows(5), URL_).length, 5);
  const [all, ...rest] = compose(rows(6), URL_);
  assert.equal(rest.length, 0);
  assert.equal(all!.subject, "Printio: 5 things to look at");
  assert.equal(all!.marks.length, 6);
  assert.match(all!.text, /School 5/);
  assert.ok(all!.text.endsWith("\nhttps://beta.printio.app/platform"));
  assert.doesNotMatch(all!.text, /\/schools\//);
});

test("control characters in a school's name never reach the subject", () => {
  assert.equal(cleanName("Evil\r\nBcc: x@y\u0000\u202e School"), "Evil Bcc: x@y School");
  assert.equal(compose([due({ school: "A\nB" })], URL_)[0]!.subject, "Printio: A B: print server offline");
  assert.equal(cleanName("\n"), "A school");
});
