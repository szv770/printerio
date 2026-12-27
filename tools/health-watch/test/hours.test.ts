import assert from "node:assert/strict";
import { test } from "node:test";
import { maySend, zoneOr } from "../src/hours.ts";

const NY = "America/New_York";
/** Local time in New York, with the offset in force on that date. */
const at = (local: string, offset: "-04:00" | "-05:00") => Date.parse(`${local}:00${offset}`);
const ok = (local: string, offset: "-04:00" | "-05:00" = "-05:00") => maySend(at(local, offset), NY);

test("weekday hours 07:00 to 22:00", () => {
  assert.equal(ok("2026-12-29T06:59"), false); // Tuesday
  assert.equal(ok("2026-12-29T07:00"), true);
  assert.equal(ok("2026-12-29T21:59"), true);
  assert.equal(ok("2026-12-29T22:00"), false);
  assert.equal(ok("2026-12-27T12:00"), true); // Sunday
});

test("Shabbos: Friday 15:00 until Sunday 07:00", () => {
  assert.equal(ok("2027-01-01T14:59"), true);
  assert.equal(ok("2027-01-01T15:00"), false);
  for (const t of ["2027-01-02T09:00", "2027-01-02T23:00", "2027-01-03T06:59"]) assert.equal(ok(t), false, t);
  assert.equal(ok("2027-01-03T07:00"), true);
});

// [first day of Yom Tov as a civil date, how many days], diaspora, 2026-2028.
const YOM_TOV: [string, number][] = [
  ["2026-04-02", 2], ["2026-04-08", 2], ["2026-05-22", 2], ["2026-09-12", 2], ["2026-09-21", 1], ["2026-09-26", 2], ["2026-10-03", 2],
  ["2027-04-22", 2], ["2027-04-28", 2], ["2027-06-11", 2], ["2027-10-02", 2], ["2027-10-11", 1], ["2027-10-16", 2], ["2027-10-23", 2],
  ["2028-04-11", 2], ["2028-04-17", 2], ["2028-05-31", 2], ["2028-09-21", 2], ["2028-09-30", 1], ["2028-10-05", 2], ["2028-10-12", 2],
];
const day = (date: string, plus: number) => new Date(Date.parse(`${date}T12:00:00Z`) + plus * 86_400_000).toISOString().slice(0, 10);

test("real Yom Tov dates 2026-2028: never on the day, only until 15:00 the day before", () => {
  for (const [first, days] of YOM_TOV) {
    for (let i = 0; i < days; i++) {
      for (const hour of ["07:00", "12:00", "21:00"]) assert.equal(maySend(Date.parse(`${day(first, i)}T${hour}:00Z`), "Europe/London"), false, `${day(first, i)} ${hour}`);
    }
    const before = day(first, -1);
    if (new Date(`${before}T12:00:00Z`).getUTCDay() !== 6) {
      assert.equal(maySend(Date.parse(`${before}T12:00:00-05:00`), NY), true, `${before} noon`);
      assert.equal(maySend(Date.parse(`${before}T16:30:00-05:00`), NY), false, `${before} afternoon`);
    }
  }
});

test("nothing extra is Yom Tov: every other day of 2026-2028 sends at noon except Shabbos", () => {
  const holy = new Set(YOM_TOV.flatMap(([first, days]) => Array.from({ length: days }, (_, i) => day(first, i))));
  for (let d = "2026-01-01"; d < "2029-01-01"; d = day(d, 1)) {
    const saturday = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    assert.equal(maySend(Date.parse(`${d}T12:00:00-05:00`), NY), !saturday && !holy.has(d), d);
  }
});

test("chol hamoed sends, and leap year Adar is not Nisan", () => {
  assert.equal(ok("2027-04-26T12:00", "-04:00"), true); // chol hamoed Pesach (Monday)
  assert.equal(ok("2027-03-23T12:00", "-04:00"), true); // 14 Adar II 5787, Purim, a leap year
  assert.equal(ok("2027-03-24T16:00", "-04:00"), true); // a month before Nisan 15: an Adar II day, not Pesach
});

test("both daylight saving changes", () => {
  // 8 March 2026: clocks go forward. 07:00 local is 11:00 UTC that day (12:00 the week before).
  assert.equal(maySend(Date.parse("2026-03-01T11:30:00Z"), NY), false);
  assert.equal(maySend(Date.parse("2026-03-08T11:00:00Z"), NY), true);
  assert.equal(maySend(Date.parse("2026-03-08T10:59:00Z"), NY), false);
  // 1 November 2026: clocks go back. 07:00 local is 12:00 UTC.
  assert.equal(maySend(Date.parse("2026-11-01T11:30:00Z"), NY), false);
  assert.equal(maySend(Date.parse("2026-11-01T12:00:00Z"), NY), true);
});

test("the school's own timezone; unknown means New York", () => {
  const t = Date.parse("2026-12-29T06:00:00Z"); // 08:00 in Jerusalem, 01:00 in New York
  assert.equal(maySend(t, "Asia/Jerusalem"), true);
  assert.equal(maySend(t, NY), false);
  for (const bad of [null, "", "Nowhere/City", "UTC"]) assert.equal(zoneOr(bad), NY);
});
