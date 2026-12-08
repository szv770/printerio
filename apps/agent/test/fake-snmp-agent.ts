/** A fake SNMP v2c agent on 127.0.0.1 (random port) that answers GetNext from a fixed table. Test helper only. */
import dgram from "node:dgram";
import { compareOids, decodeMessage, encodeMessage, PDU_RESPONSE, type SnmpMessage, type SnmpVarbind } from "../src/snmp.js";

export interface FakeAgent {
  port: number;
  requests: SnmpMessage[];
  close(): Promise<void>;
}

export interface FakeAgentOptions {
  /** Never answer. */
  silent?: boolean;
  /** Before each real answer, send one with a different request id. */
  sendWrongIdFirst?: boolean;
  /** Answer only from a second socket (another port). */
  answerFromOtherPort?: boolean;
  /** Always answer with the first row, whatever was asked (a broken agent). */
  loop?: boolean;
}

export async function fakeSnmpAgent(table: SnmpVarbind[], opts: FakeAgentOptions = {}): Promise<FakeAgent> {
  const sorted = [...table].sort((a, b) => compareOids(a.oid, b.oid));
  const requests: SnmpMessage[] = [];
  const server = dgram.createSocket("udp4");
  const other = dgram.createSocket("udp4");
  server.on("message", (data, rinfo) => {
    const req = decodeMessage(data);
    if (!req) return;
    requests.push(req);
    if (opts.silent) return;
    const asked = req.varbinds[0]?.oid ?? "0.0";
    const next = opts.loop ? sorted[0] : sorted.find((r) => compareOids(r.oid, asked) > 0);
    const vb: SnmpVarbind = next ?? { oid: asked, value: { type: "endOfMibView" } };
    const answer = (requestId: number) => encodeMessage({ community: req.community, pduType: PDU_RESPONSE, requestId, errorStatus: 0, errorIndex: 0, varbinds: [vb] });
    if (opts.sendWrongIdFirst) server.send(answer(req.requestId ^ 0x55), rinfo.port, rinfo.address);
    (opts.answerFromOtherPort ? other : server).send(answer(req.requestId), rinfo.port, rinfo.address);
  });
  await Promise.all([
    new Promise<void>((resolve) => server.bind(0, "127.0.0.1", resolve)),
    new Promise<void>((resolve) => other.bind(0, "127.0.0.1", resolve)),
  ]);
  return {
    port: server.address().port,
    requests,
    close: () =>
      Promise.all([new Promise<void>((resolve) => server.close(() => resolve())), new Promise<void>((resolve) => other.close(() => resolve()))]).then(() => undefined),
  };
}
