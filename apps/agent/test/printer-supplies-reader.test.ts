import { afterEach, describe, expect, it, vi } from "vitest";
import { readPrinterSupplies } from "../src/printer-supplies-reader.js";
import type { SnmpValue, SnmpVarbind } from "../src/snmp.js";
import { fakeSnmpAgent, type FakeAgent } from "./fake-snmp-agent.js";

const IN = "1.3.6.1.2.1.43.8.2.1";
const SUP = "1.3.6.1.2.1.43.11.1.1";
const int = (value: number): SnmpValue => ({ type: "integer", value });
const str = (s: string): SnmpValue => ({ type: "octets", value: Buffer.from(s) });

/** Kyocera-like: hrDeviceIndex 1, three trays (one empty, one MP tray with "some remaining"), toner low, staples unknown amount. */
const KYOCERA: SnmpVarbind[] = [
  { oid: `${IN}.9.1.1`, value: int(550) },
  { oid: `${IN}.9.1.2`, value: int(550) },
  { oid: `${IN}.9.1.3`, value: int(100) },
  { oid: `${IN}.10.1.1`, value: int(0) },
  { oid: `${IN}.10.1.2`, value: int(400) },
  { oid: `${IN}.10.1.3`, value: int(-3) },
  { oid: `${IN}.12.1.1`, value: str("Letter") },
  { oid: `${IN}.12.1.2`, value: str("Ledger") },
  { oid: `${IN}.13.1.1`, value: str("Cassette 1") },
  { oid: `${IN}.13.1.2`, value: str("Cassette 2") },
  { oid: `${IN}.13.1.3`, value: str("") },
  { oid: `${IN}.18.1.1`, value: str("Cassette 1 (550 sheets)") },
  { oid: `${IN}.18.1.3`, value: str("MP Tray") },
  { oid: `${IN}.19.1.1`, value: int(1) }, // a column we do not read
  { oid: `${SUP}.4.1.1`, value: int(3) }, // supplyThatIsConsumed
  { oid: `${SUP}.4.1.2`, value: int(3) },
  { oid: `${SUP}.4.1.3`, value: int(4) }, // receptacleThatIsFilled: dropped
  { oid: `${SUP}.6.1.1`, value: str("Black Toner\0") },
  { oid: `${SUP}.6.1.2`, value: str("Staple") },
  { oid: `${SUP}.6.1.3`, value: str("Waste Toner Box") },
  { oid: `${SUP}.8.1.1`, value: int(100) },
  { oid: `${SUP}.8.1.2`, value: int(-2) },
  { oid: `${SUP}.8.1.3`, value: int(100) },
  { oid: `${SUP}.9.1.1`, value: int(10) },
  { oid: `${SUP}.9.1.2`, value: int(-3) },
  { oid: `${SUP}.9.1.3`, value: int(90) },
  { oid: `${SUP}.10.1.1`, value: int(1) },
];

describe("readPrinterSupplies", () => {
  let agent: FakeAgent | null = null;
  afterEach(async () => {
    await agent?.close();
    agent = null;
  });

  it("reads trays and supplies from a Kyocera-like Printer MIB", async () => {
    agent = await fakeSnmpAgent(KYOCERA);
    const snap = await readPrinterSupplies("127.0.0.1", { port: agent.port, timeoutMs: 500 });
    expect(snap).toEqual({
      trays: [
        { key: "1", printerName: "Cassette 1", level: "empty", percent: 0, mediaName: "Letter" },
        { key: "2", printerName: "Cassette 2", level: "ok", percent: 73, mediaName: "Ledger" },
        { key: "3", printerName: "MP Tray", level: "ok", percent: null, mediaName: null },
      ],
      supplies: [
        { key: "1", name: "Black Toner", level: "low", percent: 10 },
        { key: "2", name: "Staple", level: "ok", percent: null },
      ],
    });
    expect(agent.requests.every((r) => r.community === "public")).toBe(true);
  });

  it("names a tray with no name or description 'Tray <key>' and ignores rows of a second device", async () => {
    agent = await fakeSnmpAgent([
      { oid: `${IN}.10.1.4`, value: int(5) },
      { oid: `${IN}.10.2.1`, value: int(5) },
      { oid: `${IN}.9.1.4`, value: int(10) },
    ]);
    const snap = await readPrinterSupplies("127.0.0.1", { port: agent.port, timeoutMs: 500 });
    expect(snap).toEqual({ trays: [{ key: "4", printerName: "Tray 4", level: "ok", percent: 50, mediaName: null }], supplies: [] });
  });

  it("a printer with no Printer MIB gives null", async () => {
    agent = await fakeSnmpAgent([]);
    expect(await readPrinterSupplies("127.0.0.1", { port: agent.port, timeoutMs: 500 })).toBeNull();
  });

  it("a silent printer gives null within the budget, never made-up values", async () => {
    agent = await fakeSnmpAgent(KYOCERA, { silent: true });
    const t0 = Date.now();
    expect(await readPrinterSupplies("127.0.0.1", { port: agent.port, timeoutMs: 200, budgetMs: 300 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("one failed column makes the whole read null", async () => {
    let n = 0;
    const walk = vi.fn(async () => (++n === 3 ? null : []));
    expect(await readPrinterSupplies("10.0.0.5", { walk })).toBeNull();
    expect(walk).toHaveBeenCalledTimes(3);
  });

  it("leaves out a receptacle (waste toner box) even when it reports a low level", async () => {
    agent = await fakeSnmpAgent([
      { oid: `${SUP}.4.1.1`, value: int(4) },
      { oid: `${SUP}.6.1.1`, value: str("Waste Toner Box") },
      { oid: `${SUP}.8.1.1`, value: int(100) },
      { oid: `${SUP}.9.1.1`, value: int(5) },
    ]);
    expect(await readPrinterSupplies("127.0.0.1", { port: agent.port, timeoutMs: 500 })).toBeNull();
  });
});
