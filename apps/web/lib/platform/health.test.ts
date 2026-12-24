import { describe, expect, it } from "vitest";
import { LATEST_AGENT_VERSION } from "@printio/shared";
import { schoolHealth, sortTroubleFirst, type HealthInput, type PrinterState, type ServerState } from "./health";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const server = (over: Partial<ServerState> = {}): ServerState => ({
  status: "active", paused: false, version: LATEST_AGENT_VERSION, lastSeenAt: ago(1), webState: null, webAt: null, ...over,
});
const printer = (over: Partial<PrinterState> = {}): PrinterState => ({
  status: "online", statusCode: 10001, lastStatusAt: ago(1), supplies: null, suppliesAt: null, ...over,
});
const input = (over: Partial<HealthInput> = {}): HealthInput => ({ servers: [server()], printers: [printer()], failedToday: 0, stuck: 0, ...over });
const health = (over: Partial<HealthInput> = {}) => schoolHealth(input(over), NOW);

describe("schoolHealth", () => {
  it("green when all is well", () => {
    expect(health()).toEqual({ level: "green", reasons: ["Everything looks fine"] });
  });
  it("red when no print server is online, saying when it was last seen", () => {
    expect(health({ servers: [server({ lastSeenAt: ago(180) })] })).toMatchObject({ level: "red", reasons: ["Print server offline, last seen 3 h ago"] });
    expect(health({ servers: [server({ lastSeenAt: null })] }).reasons[0]).toBe("Print server offline, it has never connected");
  });
  it("yellow when one of two is offline, paused, not set up, or out of date", () => {
    expect(health({ servers: [server(), server({ lastSeenAt: ago(60) })] })).toMatchObject({ level: "yellow", reasons: ["1 of 2 print servers is offline"] });
    expect(health({ servers: [server({ paused: true })] })).toMatchObject({ level: "yellow", reasons: ["Print server is paused"] });
    expect(health({ servers: [] })).toMatchObject({ level: "yellow", reasons: ["No print server set up yet"] });
    expect(health({ servers: [server({ version: "0.0.1" })] }).reasons).toEqual([`Update needed (has 0.0.1, newest is ${LATEST_AGENT_VERSION})`]);
  });
  it("ignores a disabled server", () => {
    expect(health({ servers: [server(), server({ status: "disabled", lastSeenAt: null, version: "0.0.1" })] }).level).toBe("green");
  });
  it("printer trouble: one of two is yellow, all of them is red", () => {
    const jam = printer({ status: "error", statusCode: 42001 });
    expect(health({ printers: [printer(), jam] })).toMatchObject({ level: "yellow", reasons: ["A printer has a paper jam"] });
    expect(health({ printers: [jam] }).level).toBe("red");
  });
  it("does not trust an old printer report", () => {
    expect(health({ printers: [printer({ status: "error", lastStatusAt: ago(60) })] }).level).toBe("green");
  });
  it("an empty tray or toner is yellow, from a fresh report only", () => {
    const supplies = { trays: [{ key: "1", printerName: "Cassette 1", level: "empty", percent: 0, mediaName: null }], supplies: [] };
    expect(health({ printers: [printer({ supplies, suppliesAt: ago(1) })] })).toMatchObject({ level: "yellow", reasons: ["A paper tray is empty"] });
    expect(health({ printers: [printer({ supplies, suppliesAt: ago(90) })] }).level).toBe("green");
  });
  it("jobs stuck or failed today: a few are yellow, many are red", () => {
    expect(health({ stuck: 1 })).toMatchObject({ level: "yellow", reasons: ["1 job is stuck"] });
    expect(health({ stuck: 3 }).level).toBe("red");
    expect(health({ failedToday: 2 })).toMatchObject({ level: "yellow", reasons: ["2 jobs failed today"] });
    expect(health({ failedToday: 5 }).level).toBe("red");
  });
  it("a failed or stalled website update is yellow", () => {
    expect(health({ servers: [server({ webState: "failed", webAt: ago(5) })] }).reasons).toEqual(["The last website update failed"]);
    expect(health({ servers: [server({ webState: "building", webAt: ago(90) })] }).reasons).toEqual(["A website update has not finished"]);
    expect(health({ servers: [server({ webState: "building", webAt: ago(2) })] }).level).toBe("green");
  });
  it("puts the red reason first", () => {
    expect(health({ stuck: 1, servers: [server({ lastSeenAt: ago(60) })] }).reasons[0]).toMatch(/offline/);
  });
  it("sorts trouble first, then by name", () => {
    const rows = [["b", "green"], ["a", "yellow"], ["z", "red"], ["a", "green"]].map(([name, level]) => ({ name: name!, health: { level: level as "red", reasons: ["x"] } }));
    expect(sortTroubleFirst(rows).map((r) => `${r.health.level}:${r.name}`)).toEqual(["red:z", "yellow:a", "green:a", "green:b"]);
  });
});
