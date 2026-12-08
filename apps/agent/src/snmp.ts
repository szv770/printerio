/**
 * A tiny, dependency-free, READ-ONLY SNMP v2c client: it can only send GetNext requests (never Set), and it walks one
 * subtree at a time. Used to read paper trays and supplies from a direct-port printer (printer-supplies-reader.ts).
 *
 * Everything that comes back over the network is treated as hostile: every length is bounds-checked, nested lengths may
 * not run past their parent, OCTET STRINGs are capped, OIDs are capped, decoding never throws to the caller, and
 * datagrams from any address/port other than the one asked, or with a request id we did not send, are ignored.
 */
import dgram from "node:dgram";
import dns from "node:dns/promises";
import net from "node:net";
import { randomInt } from "node:crypto";

export const SNMP_PORT = 161;
const VERSION_2C = 1;
/** Longest OCTET STRING value kept (longer ones are cut, never trusted to size anything). */
export const MAX_OCTETS = 255;
/** Most sub-identifiers accepted in one OID (RFC 2578 allows 128). */
const MAX_OID_ARCS = 128;
/** Hard cap on rows one walk returns, whatever the caller asks. */
export const MAX_WALK_ROWS = 200;

const TAG = {
  INTEGER: 0x02,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  SEQUENCE: 0x30,
  IP_ADDRESS: 0x40,
  COUNTER32: 0x41,
  GAUGE32: 0x42,
  TIMETICKS: 0x43,
  COUNTER64: 0x46,
  NO_SUCH_OBJECT: 0x80,
  NO_SUCH_INSTANCE: 0x81,
  END_OF_MIB_VIEW: 0x82,
  GET_NEXT_REQUEST: 0xa1,
  RESPONSE: 0xa2,
} as const;
export const PDU_GET_NEXT = TAG.GET_NEXT_REQUEST;
export const PDU_RESPONSE = TAG.RESPONSE;

export type SnmpValue =
  | { type: "integer"; value: number }
  | { type: "octets"; value: Buffer }
  | { type: "oid"; value: string }
  | { type: "null" }
  | { type: "counter32" | "gauge32" | "timeticks"; value: number }
  | { type: "noSuchObject" | "noSuchInstance" | "endOfMibView" }
  | { type: "other"; tag: number };

export interface SnmpVarbind {
  oid: string;
  value: SnmpValue;
}

export interface SnmpMessage {
  version: number;
  community: string;
  pduType: number;
  requestId: number;
  errorStatus: number;
  errorIndex: number;
  varbinds: SnmpVarbind[];
}

class BerError extends Error {}

// ---------------------------------------------------------------- encoding

function encodeLength(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeLength(content.length), content]);
}

/** Two's-complement, minimal length, 32-bit signed range. */
function encodeIntegerContent(n: number): Buffer {
  if (!Number.isInteger(n) || n < -0x80000000 || n > 0xffffffff) throw new BerError("integer out of range");
  const bytes: number[] = [];
  let v = BigInt(n);
  for (;;) {
    const b = Number(v & 0xffn);
    bytes.unshift(b);
    v >>= 8n;
    if ((v === 0n && (b & 0x80) === 0) || (v === -1n && (b & 0x80) !== 0)) break;
  }
  return Buffer.from(bytes);
}

export function parseOid(oid: string): number[] {
  const arcs = oid.replace(/^\./, "").split(".").map((s) => (/^[0-9]+$/.test(s) ? Number(s) : NaN));
  if (arcs.length < 2 || arcs.length > MAX_OID_ARCS || arcs.some((a) => !Number.isSafeInteger(a) || a > 0xffffffff)) throw new BerError(`bad OID: ${oid}`);
  if (arcs[0]! > 2 || (arcs[0]! < 2 && arcs[1]! > 39)) throw new BerError(`bad OID: ${oid}`);
  return arcs;
}

function encodeOidContent(oid: string): Buffer {
  const arcs = parseOid(oid);
  const out: number[] = [];
  const pushArc = (n: number) => {
    const chunk: number[] = [n & 0x7f];
    n = Math.floor(n / 128);
    while (n > 0) {
      chunk.unshift((n & 0x7f) | 0x80);
      n = Math.floor(n / 128);
    }
    out.push(...chunk);
  };
  pushArc(arcs[0]! * 40 + arcs[1]!);
  for (const a of arcs.slice(2)) pushArc(a);
  return Buffer.from(out);
}

function encodeValue(v: SnmpValue): Buffer {
  switch (v.type) {
    case "integer":
      return tlv(TAG.INTEGER, encodeIntegerContent(v.value));
    case "octets":
      return tlv(TAG.OCTET_STRING, v.value);
    case "oid":
      return tlv(TAG.OID, encodeOidContent(v.value));
    case "null":
      return tlv(TAG.NULL, Buffer.alloc(0));
    case "counter32":
      return tlv(TAG.COUNTER32, encodeIntegerContent(v.value));
    case "gauge32":
      return tlv(TAG.GAUGE32, encodeIntegerContent(v.value));
    case "timeticks":
      return tlv(TAG.TIMETICKS, encodeIntegerContent(v.value));
    case "noSuchObject":
      return tlv(TAG.NO_SUCH_OBJECT, Buffer.alloc(0));
    case "noSuchInstance":
      return tlv(TAG.NO_SUCH_INSTANCE, Buffer.alloc(0));
    case "endOfMibView":
      return tlv(TAG.END_OF_MIB_VIEW, Buffer.alloc(0));
    case "other":
      return tlv(v.tag, Buffer.alloc(0));
  }
}

/** Encodes a whole SNMP message. The client only ever sends PDU_GET_NEXT; PDU_RESPONSE exists for the test responder. */
export function encodeMessage(m: Omit<SnmpMessage, "version"> & { version?: number }): Buffer {
  if (m.pduType !== PDU_GET_NEXT && m.pduType !== PDU_RESPONSE) throw new BerError("only GetNext and Response PDUs are supported");
  const varbinds = tlv(TAG.SEQUENCE, Buffer.concat(m.varbinds.map((vb) => tlv(TAG.SEQUENCE, Buffer.concat([tlv(TAG.OID, encodeOidContent(vb.oid)), encodeValue(vb.value)])))));
  const pdu = tlv(
    m.pduType,
    Buffer.concat([
      tlv(TAG.INTEGER, encodeIntegerContent(m.requestId)),
      tlv(TAG.INTEGER, encodeIntegerContent(m.errorStatus)),
      tlv(TAG.INTEGER, encodeIntegerContent(m.errorIndex)),
      varbinds,
    ]),
  );
  return tlv(
    TAG.SEQUENCE,
    Buffer.concat([tlv(TAG.INTEGER, encodeIntegerContent(m.version ?? VERSION_2C)), tlv(TAG.OCTET_STRING, Buffer.from(m.community, "utf8")), pdu]),
  );
}

export function encodeGetNextRequest(requestId: number, community: string, oids: string[]): Buffer {
  return encodeMessage({ community, pduType: PDU_GET_NEXT, requestId, errorStatus: 0, errorIndex: 0, varbinds: oids.map((oid) => ({ oid, value: { type: "null" } })) });
}

// ---------------------------------------------------------------- decoding

interface Tlv {
  tag: number;
  start: number; // first content byte
  end: number; // one past the last content byte
}

/** Reads one TLV at `pos`, which must lie wholly inside [pos, limit). */
function readTlv(buf: Buffer, pos: number, limit: number): Tlv {
  if (limit > buf.length || pos + 2 > limit) throw new BerError("truncated header");
  const tag = buf[pos]!;
  if ((tag & 0x1f) === 0x1f) throw new BerError("multi-byte tags not supported");
  let len = buf[pos + 1]!;
  let p = pos + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new BerError("indefinite or oversized length");
    if (p + n > limit) throw new BerError("truncated length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[p + i]!;
    p += n;
  }
  if (len > limit - p) throw new BerError("length beyond buffer");
  return { tag, start: p, end: p + len };
}

function expect(t: Tlv, tag: number): Tlv {
  if (t.tag !== tag) throw new BerError(`expected tag 0x${tag.toString(16)}, got 0x${t.tag.toString(16)}`);
  return t;
}

function decodeSigned(buf: Buffer, t: Tlv): number {
  const n = t.end - t.start;
  if (n < 1 || n > 4) throw new BerError("bad INTEGER length");
  let v = buf[t.start]! & 0x80 ? -1 : 0;
  for (let i = t.start; i < t.end; i++) v = v * 256 + buf[i]!;
  return v;
}

function decodeUnsigned32(buf: Buffer, t: Tlv): number {
  const n = t.end - t.start;
  if (n < 1 || n > 5 || (n === 5 && buf[t.start] !== 0)) throw new BerError("bad unsigned length");
  let v = 0;
  for (let i = t.start; i < t.end; i++) v = v * 256 + buf[i]!;
  return v > 0xffffffff ? v % 0x100000000 : v;
}

function decodeOid(buf: Buffer, t: Tlv): string {
  if (t.end - t.start < 1) throw new BerError("empty OID");
  const arcs: number[] = [];
  let cur = 0;
  let inArc = false;
  for (let i = t.start; i < t.end; i++) {
    const b = buf[i]!;
    if (!inArc && b === 0x80) throw new BerError("non-minimal OID arc");
    cur = cur * 128 + (b & 0x7f);
    if (cur > 0xffffffff) throw new BerError("OID arc too large");
    inArc = true;
    if ((b & 0x80) === 0) {
      arcs.push(cur);
      cur = 0;
      inArc = false;
      if (arcs.length > MAX_OID_ARCS) throw new BerError("OID too long");
    }
  }
  if (inArc) throw new BerError("truncated OID arc");
  const first = arcs.shift()!;
  const head = first < 80 ? [Math.floor(first / 40), first % 40] : [2, first - 80];
  return [...head, ...arcs].join(".");
}

function decodeValue(buf: Buffer, t: Tlv): SnmpValue {
  const empty = t.end === t.start;
  switch (t.tag) {
    case TAG.INTEGER:
      return { type: "integer", value: decodeSigned(buf, t) };
    case TAG.OCTET_STRING:
      return { type: "octets", value: Buffer.from(buf.subarray(t.start, Math.min(t.end, t.start + MAX_OCTETS))) };
    case TAG.OID:
      return { type: "oid", value: decodeOid(buf, t) };
    case TAG.NULL:
      if (!empty) throw new BerError("NULL with content");
      return { type: "null" };
    case TAG.COUNTER32:
      return { type: "counter32", value: decodeUnsigned32(buf, t) };
    case TAG.GAUGE32:
      return { type: "gauge32", value: decodeUnsigned32(buf, t) };
    case TAG.TIMETICKS:
      return { type: "timeticks", value: decodeUnsigned32(buf, t) };
    case TAG.NO_SUCH_OBJECT:
      return { type: "noSuchObject" };
    case TAG.NO_SUCH_INSTANCE:
      return { type: "noSuchInstance" };
    case TAG.END_OF_MIB_VIEW:
      return { type: "endOfMibView" };
    default:
      if ((t.tag & 0x20) !== 0) throw new BerError("unexpected constructed value");
      return { type: "other", tag: t.tag };
  }
}

/** Decodes one SNMP v1/v2c message. Returns null for anything malformed; never throws. */
export function decodeMessage(buf: Buffer): SnmpMessage | null {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 2) return null;
    const msg = expect(readTlv(buf, 0, buf.length), TAG.SEQUENCE);
    let p = msg.start;
    const ver = expect(readTlv(buf, p, msg.end), TAG.INTEGER);
    const version = decodeSigned(buf, ver);
    p = ver.end;
    const comm = expect(readTlv(buf, p, msg.end), TAG.OCTET_STRING);
    if (comm.end - comm.start > MAX_OCTETS) return null;
    const community = buf.toString("utf8", comm.start, comm.end);
    p = comm.end;
    const pdu = readTlv(buf, p, msg.end);
    if (pdu.tag !== PDU_GET_NEXT && pdu.tag !== PDU_RESPONSE) return null;
    let q = pdu.start;
    const rid = expect(readTlv(buf, q, pdu.end), TAG.INTEGER);
    q = rid.end;
    const es = expect(readTlv(buf, q, pdu.end), TAG.INTEGER);
    q = es.end;
    const ei = expect(readTlv(buf, q, pdu.end), TAG.INTEGER);
    q = ei.end;
    const list = expect(readTlv(buf, q, pdu.end), TAG.SEQUENCE);
    const varbinds: SnmpVarbind[] = [];
    let r = list.start;
    while (r < list.end) {
      if (varbinds.length >= MAX_WALK_ROWS) return null;
      const vb = expect(readTlv(buf, r, list.end), TAG.SEQUENCE);
      const name = expect(readTlv(buf, vb.start, vb.end), TAG.OID);
      const val = readTlv(buf, name.end, vb.end);
      if (val.end !== vb.end) throw new BerError("trailing bytes in varbind");
      varbinds.push({ oid: decodeOid(buf, name), value: decodeValue(buf, val) });
      r = vb.end;
    }
    return { version, community, pduType: pdu.tag, requestId: decodeSigned(buf, rid), errorStatus: decodeSigned(buf, es), errorIndex: decodeSigned(buf, ei), varbinds };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- OID helpers

export function compareOids(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return x.length - y.length;
}

export function isUnder(oid: string, base: string): boolean {
  return oid.startsWith(`${base}.`);
}

// ---------------------------------------------------------------- client

export interface WalkOptions {
  /** Stop after this many rows (capped at MAX_WALK_ROWS). */
  maxRows?: number;
  /** Wait at most this long for each answer (default 1000 ms). */
  timeoutMs?: number;
  /** The whole walk must finish within this (default 3000 ms). */
  budgetMs?: number;
  /** UDP port (default 161); configurable for tests. */
  port?: number;
}

/**
 * Walks `baseOid` with GetNext. Returns the rows inside the subtree, in order, stopping when the agent leaves the subtree,
 * reports an error or end of view, returns a non-increasing OID, or `maxRows` is reached. Returns null on a timeout, a
 * socket error, or when the overall budget runs out: an incomplete answer is never passed on as complete. Never throws.
 */
export async function walk(host: string, community: string, baseOid: string, opts: WalkOptions = {}): Promise<SnmpVarbind[] | null> {
  const maxRows = Math.max(1, Math.min(opts.maxRows ?? MAX_WALK_ROWS, MAX_WALK_ROWS));
  const timeoutMs = opts.timeoutMs ?? 1000;
  const deadline = Date.now() + (opts.budgetMs ?? 3000);
  const port = opts.port ?? SNMP_PORT;
  let base: string;
  try {
    base = parseOid(baseOid).join(".");
  } catch {
    return null;
  }

  let address: string;
  try {
    address = net.isIP(host) ? host : (await dns.lookup(host)).address;
  } catch {
    return null;
  }
  if (Date.now() >= deadline) return null;

  const socket = dgram.createSocket(net.isIPv6(address) ? "udp6" : "udp4");
  let pending: { requestId: number; resolve: (m: SnmpMessage | null) => void } | null = null;
  socket.on("error", () => pending?.resolve(null));
  socket.on("message", (data, rinfo) => {
    if (!pending || rinfo.port !== port || !sameAddress(rinfo.address, address)) return; // not who we asked
    const m = decodeMessage(data);
    if (!m || m.pduType !== PDU_RESPONSE || m.requestId !== pending.requestId) return; // stale, forged or garbage
    pending.resolve(m);
  });

  const ask = (oid: string): Promise<SnmpMessage | null> =>
    new Promise((resolve) => {
      const requestId = randomInt(1, 0x7fffffff);
      const wait = Math.min(timeoutMs, deadline - Date.now());
      if (wait <= 0) return resolve(null);
      const timer = setTimeout(() => done(null), wait);
      const done = (m: SnmpMessage | null) => {
        clearTimeout(timer);
        pending = null;
        resolve(m);
      };
      pending = { requestId, resolve: done };
      socket.send(encodeGetNextRequest(requestId, community, [oid]), port, address, (err) => {
        if (err) done(null);
      });
    });

  const rows: SnmpVarbind[] = [];
  try {
    let current = base;
    while (rows.length < maxRows) {
      const res = await ask(current);
      if (!res) return null;
      if (res.errorStatus !== 0 || res.varbinds.length !== 1) break; // e.g. noSuchName from a v1-style agent: end of walk
      const vb = res.varbinds[0]!;
      const t = vb.value.type;
      if (t === "endOfMibView" || t === "noSuchObject" || t === "noSuchInstance") break;
      if (!isUnder(vb.oid, base) || compareOids(vb.oid, current) <= 0) break; // left the subtree, or a looping agent
      rows.push(vb);
      current = vb.oid;
    }
    return rows;
  } catch {
    return null;
  } finally {
    try {
      socket.close();
    } catch {
      // already closed
    }
  }
}

function sameAddress(a: string, b: string): boolean {
  const strip = (s: string) => s.toLowerCase().replace(/^::ffff:/, "");
  return strip(a) === strip(b);
}
