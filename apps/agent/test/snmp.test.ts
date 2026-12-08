import { afterEach, describe, expect, it } from "vitest";
import { decodeMessage, encodeGetNextRequest, encodeMessage, MAX_OCTETS, PDU_GET_NEXT, PDU_RESPONSE, walk, type SnmpValue, type SnmpVarbind } from "../src/snmp.js";
import { fakeSnmpAgent, type FakeAgent } from "./fake-snmp-agent.js";

describe("BER encoding", () => {
  it("encodes a GetNext request exactly as the standard says", () => {
    const hex = encodeGetNextRequest(1, "public", ["1.3.6.1.2.1.1.1"]).toString("hex");
    expect(hex).toBe("30250201010406" + "7075626c6963" + "a118020101020100020100300d300b06072b060102010101" + "0500");
  });

  it("round-trips every value type, including negative and boundary integers", () => {
    const values: SnmpValue[] = [
      { type: "integer", value: -3 },
      { type: "integer", value: -2 },
      { type: "integer", value: 0 },
      { type: "integer", value: 127 },
      { type: "integer", value: 128 },
      { type: "integer", value: -129 },
      { type: "integer", value: 2147483647 },
      { type: "integer", value: -2147483648 },
      { type: "octets", value: Buffer.from("Black Toner") },
      { type: "oid", value: "1.3.6.1.4.1.1347.43" },
      { type: "null" },
      { type: "gauge32", value: 4294967295 },
      { type: "counter32", value: 200 },
      { type: "endOfMibView" },
      { type: "noSuchObject" },
      { type: "noSuchInstance" },
    ];
    const varbinds: SnmpVarbind[] = values.map((value, i) => ({ oid: `1.3.6.1.2.1.43.11.1.1.9.1.${i + 1}`, value }));
    const msg = { version: 1, community: "public", pduType: PDU_RESPONSE, requestId: 123456789, errorStatus: 0, errorIndex: 0, varbinds };
    expect(decodeMessage(encodeMessage(msg))).toEqual(msg);
  });

  it("round-trips large OID arcs and a long (multi-byte length) message", () => {
    const varbinds = Array.from({ length: 30 }, (_, i) => ({ oid: `1.3.6.1.4.1.4294967295.${i}`, value: { type: "octets" as const, value: Buffer.alloc(20, 65) } }));
    const msg = { version: 1, community: "public", pduType: PDU_GET_NEXT, requestId: 7, errorStatus: 0, errorIndex: 0, varbinds };
    const buf = encodeMessage(msg);
    expect(buf.length).toBeGreaterThan(256);
    expect(decodeMessage(buf)).toEqual(msg);
  });
});

describe("BER decoding treats the network as hostile", () => {
  const good = encodeMessage({
    community: "public",
    pduType: PDU_RESPONSE,
    requestId: 42,
    errorStatus: 0,
    errorIndex: 0,
    varbinds: [{ oid: "1.3.6.1.2.1.43.8.2.1.13.1.1", value: { type: "octets", value: Buffer.from("Cassette 1") } }],
  });

  it("rejects every truncation of a good packet", () => {
    for (let n = 0; n < good.length; n++) expect(decodeMessage(good.subarray(0, n))).toBeNull();
    expect(decodeMessage(good)).not.toBeNull();
  });

  it("rejects a length that runs past the buffer, indefinite lengths and 5-byte lengths", () => {
    const longer = Buffer.from(good);
    longer[1] = longer[1]! + 1;
    expect(decodeMessage(longer)).toBeNull();
    expect(decodeMessage(Buffer.from([0x30, 0x80, 0x02, 0x01, 0x01, 0x00, 0x00]))).toBeNull();
    expect(decodeMessage(Buffer.from([0x30, 0x85, 0xff, 0xff, 0xff, 0xff, 0xff]))).toBeNull();
    expect(decodeMessage(Buffer.from([0x30, 0x84, 0x7f, 0xff, 0xff, 0xff, 0x02]))).toBeNull();
  });

  it("rejects an OCTET STRING claiming more bytes than were sent", () => {
    const vb = Buffer.from([0x30, 0x0a, 0x06, 0x03, 0x2b, 0x06, 0x01, 0x04, 0x82, 0xff, 0xff, 0x41]);
    expect(decodeMessage(wrap(vb))).toBeNull();
  });

  it("cuts an oversized OCTET STRING to MAX_OCTETS instead of trusting it", () => {
    const m = encodeMessage({ community: "public", pduType: PDU_RESPONSE, requestId: 1, errorStatus: 0, errorIndex: 0, varbinds: [{ oid: "1.3.6.1", value: { type: "octets", value: Buffer.alloc(5000, 66) } }] });
    const d = decodeMessage(m)!;
    const v = d.varbinds[0]!.value;
    expect(v.type === "octets" && v.value.length).toBe(MAX_OCTETS);
  });

  it("rejects bad integers, bad OIDs, NULL with content and trailing bytes", () => {
    // 9-byte INTEGER as the request id
    expect(decodeMessage(Buffer.from([0x30, 0x0e, 0x02, 0x01, 0x01, 0x04, 0x00, 0xa2, 0x0b, 0x02, 0x09, 1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBeNull();
    // OID whose last arc never ends
    expect(decodeMessage(wrap(Buffer.from([0x30, 0x06, 0x06, 0x02, 0x2b, 0x86, 0x05, 0x00])))).toBeNull();
    // NULL with a content byte
    expect(decodeMessage(wrap(Buffer.from([0x30, 0x06, 0x06, 0x01, 0x2b, 0x05, 0x01, 0x00])))).toBeNull();
    // varbind with a second value after the first
    expect(decodeMessage(wrap(Buffer.from([0x30, 0x07, 0x06, 0x01, 0x2b, 0x05, 0x00, 0x05, 0x00])))).toBeNull();
    // a SET request is not something we decode
    const set = Buffer.from(good);
    set[good.indexOf(0xa2)] = 0xa3;
    expect(decodeMessage(set)).toBeNull();
  });

  it("never throws on random garbage or on random bit flips of a good packet", () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
    for (let i = 0; i < 3000; i++) {
      const g = Buffer.from(Array.from({ length: Math.floor(rnd() * 80) }, () => Math.floor(rnd() * 256)));
      expect(() => decodeMessage(g)).not.toThrow();
      const f = Buffer.from(good);
      f[Math.floor(rnd() * f.length)] = Math.floor(rnd() * 256);
      expect(() => decodeMessage(f)).not.toThrow();
    }
  });
});

/** A Response message around one raw varbind. */
function wrap(varbind: Buffer): Buffer {
  const list = Buffer.concat([Buffer.from([0x30, varbind.length]), varbind]);
  const pduBody = Buffer.concat([Buffer.from([0x02, 0x01, 0x01, 0x02, 0x01, 0x00, 0x02, 0x01, 0x00]), list]);
  const pdu = Buffer.concat([Buffer.from([0xa2, pduBody.length]), pduBody]);
  const body = Buffer.concat([Buffer.from([0x02, 0x01, 0x01, 0x04, 0x06]), Buffer.from("public"), pdu]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

describe("walk over UDP (fake agent on 127.0.0.1)", () => {
  let agent: FakeAgent | null = null;
  afterEach(async () => {
    await agent?.close();
    agent = null;
  });
  const TABLE: SnmpVarbind[] = [
    { oid: "1.3.6.1.2.1.43.8.2.1.13.1.1", value: { type: "octets", value: Buffer.from("A") } },
    { oid: "1.3.6.1.2.1.43.8.2.1.13.1.2", value: { type: "octets", value: Buffer.from("B") } },
    { oid: "1.3.6.1.2.1.43.8.2.1.13.1.3", value: { type: "octets", value: Buffer.from("C") } },
    { oid: "1.3.6.1.2.1.43.8.2.1.18.1.1", value: { type: "octets", value: Buffer.from("outside") } },
  ];

  it("returns the subtree rows in order and stops when it leaves the subtree", async () => {
    agent = await fakeSnmpAgent(TABLE);
    const rows = await walk("127.0.0.1", "public", "1.3.6.1.2.1.43.8.2.1.13", { port: agent.port, timeoutMs: 500 });
    expect(rows?.map((r) => r.oid)).toEqual(["1.3.6.1.2.1.43.8.2.1.13.1.1", "1.3.6.1.2.1.43.8.2.1.13.1.2", "1.3.6.1.2.1.43.8.2.1.13.1.3"]);
    expect(agent.requests.every((r) => r.pduType === PDU_GET_NEXT && r.community === "public")).toBe(true);
  });

  it("stops at maxRows and at endOfMibView", async () => {
    agent = await fakeSnmpAgent(TABLE);
    expect(await walk("127.0.0.1", "public", "1.3.6.1.2.1.43.8.2.1.13", { port: agent.port, maxRows: 2 })).toHaveLength(2);
    expect(await walk("127.0.0.1", "public", "1.3.6.1.2.1.43.11", { port: agent.port })).toEqual([]);
  });

  it("ignores an answer with the wrong request id and takes the right one", async () => {
    agent = await fakeSnmpAgent(TABLE, { sendWrongIdFirst: true });
    const rows = await walk("127.0.0.1", "public", "1.3.6.1.2.1.43.8.2.1.13", { port: agent.port, timeoutMs: 500 });
    expect(rows).toHaveLength(3);
  });

  it("ignores an answer from another port, then times out to null", async () => {
    agent = await fakeSnmpAgent(TABLE, { answerFromOtherPort: true });
    expect(await walk("127.0.0.1", "public", "1.3.6.1.2.1.43.8.2.1.13", { port: agent.port, timeoutMs: 200 })).toBeNull();
  });

  it("a silent agent gives null within the budget", async () => {
    agent = await fakeSnmpAgent(TABLE, { silent: true });
    const t0 = Date.now();
    expect(await walk("127.0.0.1", "public", "1.3.6.1.2.1.43.8.2.1.13", { port: agent.port, timeoutMs: 1000, budgetMs: 250 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(900);
  });

  it("stops on an agent that answers with an OID that does not move forward", async () => {
    agent = await fakeSnmpAgent(TABLE, { loop: true });
    const rows = await walk("127.0.0.1", "public", "1.3.6.1.2.1.43.8.2.1.13", { port: agent.port, timeoutMs: 500 });
    expect(rows).toHaveLength(1);
  });
});
