import { describe, expect, it } from "vitest";
import { homePrinterStatus, PRINTER_READY, STATUS_NOT_KNOWN, type HomePrinterRow } from "./home-status";

const NOW = new Date("2026-12-08T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

const tray = (key: string, printerName: string, level: string, percent: number | null = null) => ({ key, printerName, level, percent, mediaName: null });
const row = (over: Partial<HomePrinterRow> = {}): HomePrinterRow => ({
  status: "online",
  status_detail: null,
  status_code: null,
  last_status_at: ago(1),
  supplies: null,
  supplies_at: null,
  tray_labels: {},
  ...over,
});

describe("homePrinterStatus (the member home pill)", () => {
  it("a fresh online report with nothing wrong reads Printer ready", () => {
    expect(homePrinterStatus(row(), NOW, false)).toEqual({ tone: "ok", headline: PRINTER_READY, details: [], adminNotes: [], trays: [] });
  });

  it("no report for a while, or never, is not known (never claims ready on old data)", () => {
    expect(homePrinterStatus(row({ last_status_at: ago(10) }), NOW, false)).toMatchObject({ tone: "unknown", headline: STATUS_NOT_KNOWN });
    expect(homePrinterStatus(row({ last_status_at: null }), NOW, false)).toMatchObject({ tone: "unknown", headline: STATUS_NOT_KNOWN });
    expect(homePrinterStatus(row({ status: "unknown" }), NOW, false)).toMatchObject({ tone: "unknown" });
    expect(homePrinterStatus(row({ last_status_at: ago(10) }), NOW, true).adminNotes[0]).toMatch(/10 minutes/);
  });

  it("offline or error uses the printer's own words", () => {
    expect(homePrinterStatus(row({ status: "error", status_detail: "Add paper in cassette 2" }), NOW, false)).toMatchObject({
      tone: "warn",
      headline: "The printer says: Add paper in cassette 2.",
    });
    expect(homePrinterStatus(row({ status: "offline", status_detail: "Printio cannot reach the printer" }), NOW, false).headline).toBe(
      "Printio cannot reach the printer right now.",
    );
  });

  it("an empty tray warns with the admin's name for it, else the printer's", () => {
    const supplies = { trays: [tray("1", "Cassette 1", "ok", 80), tray("2", "Cassette 2", "empty", 0)], supplies: [] };
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(2) }), NOW, false)).toMatchObject({ tone: "warn", headline: "Cassette 2 is empty" });
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(2), tray_labels: { "2": "Ledger (11x17)" } }), NOW, false).headline).toBe("Ledger (11x17) is empty");
  });

  it("a low tray is a quiet detail line; the pill stays ready", () => {
    const supplies = { trays: [tray("3", "Cassette 3", "low", 10)], supplies: [] };
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(2), tray_labels: { "3": "Letter" } }), NOW, false)).toMatchObject({
      tone: "ok",
      headline: PRINTER_READY,
      details: ["Letter is running low (about 10%)"],
    });
  });

  it("toner and staples are admin notes only; members see nothing about them", () => {
    const supplies = { trays: [], supplies: [{ key: "1", name: "Black Toner", level: "low", percent: 8 }, { key: "2", name: "Staple", level: "empty", percent: 0 }] };
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(2) }), NOW, false)).toEqual({ tone: "ok", headline: PRINTER_READY, details: [], adminNotes: [], trays: [] });
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(2) }), NOW, true).adminNotes).toEqual(["Black Toner is low (about 8%)", "Staple is empty"]);
  });

  it("an old supplies snapshot is ignored", () => {
    const supplies = { trays: [tray("2", "Cassette 2", "empty", 0)], supplies: [] };
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(20) }), NOW, false)).toMatchObject({ tone: "ok", headline: PRINTER_READY });
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(20) }), NOW, true).adminNotes).toContain("Tray and toner levels have not been read recently.");
  });

  it("admins get the tray list with their names; members do not", () => {
    const supplies = { trays: [tray("1", "Cassette 1", "ok", 60)], supplies: [] };
    const r = row({ supplies, supplies_at: ago(1), tray_labels: { "1": "Booklet paper" } });
    expect(homePrinterStatus(r, NOW, true).trays).toEqual([{ key: "1", label: "Booklet paper", printerName: "Cassette 1", level: "ok", percent: 60, mediaName: null }]);
    expect(homePrinterStatus(r, NOW, false).trays).toEqual([]);
  });

  it("several empty trays are counted in the headline and listed", () => {
    const supplies = { trays: [tray("1", "A", "empty"), tray("2", "B", "empty"), tray("3", "C", "empty")], supplies: [] };
    expect(homePrinterStatus(row({ supplies, supplies_at: ago(1) }), NOW, false)).toMatchObject({
      headline: "3 paper trays are empty",
      details: ["A is empty", "B is empty", "C is empty"],
    });
  });
});
