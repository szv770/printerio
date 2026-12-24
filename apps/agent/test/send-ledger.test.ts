import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../src/logger.js";
import { alreadySent, createSendLedger, LEDGER_KEEP_MS, LEDGER_MAX_ENTRIES } from "../src/send-ledger.js";

const logger = createLogger({ level: "error" });
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "printio-ledger-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("send ledger", () => {
  it("is on disk as soon as begin returns, and survives a restart", () => {
    createSendLedger(dir, logger).begin("a", null);
    expect(createSendLedger(dir, logger).get("a")).toMatchObject({ state: "sending", personRetry: null });
  });

  it("forgets entries after 30 days and never grows past its limit", () => {
    let now = 1_000;
    const jobs = Object.fromEntries(Array.from({ length: LEDGER_MAX_ENTRIES + 5 }, (_, i) => [`j${i}`, { state: "sent", personRetry: null, at: now }]));
    writeFileSync(path.join(dir, "send-ledger.json"), JSON.stringify({ jobs }));
    const ledger = createSendLedger(dir, logger, () => now);
    ledger.begin("new", null);
    expect(ledger.get("j0")).toBeUndefined();
    expect(ledger.get("j6")).toBeDefined();
    now += LEDGER_KEEP_MS + 1;
    ledger.begin("later", null);
    expect(ledger.get("new")).toBeUndefined();
    expect(ledger.get("later")).toBeDefined();
  });

  it("keeps a damaged file aside and carries on", () => {
    writeFileSync(path.join(dir, "send-ledger.json"), "{not json");
    const ledger = createSendLedger(dir, logger);
    expect(ledger.get("a")).toBeUndefined();
    ledger.begin("a", null);
    expect(readdirSync(dir).some((f) => f.startsWith("send-ledger.json.damaged-"))).toBe(true);
  });

  it("only a newer 'Try again' gets past an entry; an older website (no field) does not", () => {
    const entry = { state: "sent" as const, personRetry: "e1", at: 0 };
    expect(alreadySent(entry, "e1")).toBe(true);
    expect(alreadySent(entry, undefined)).toBe(true);
    expect(alreadySent(entry, null)).toBe(true);
    expect(alreadySent(entry, "e2")).toBe(false);
    expect(alreadySent(undefined, "e1")).toBe(false);
  });
});
