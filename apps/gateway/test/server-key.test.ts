import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createGatewayCredential, loadServerKey } from "../src/server-key.js";

const creds = JSON.stringify({ agentId: "77777777-7777-4777-8777-777777777777", deviceSecret: "abc" });
const KEY = "77777777-7777-4777-8777-777777777777.abc";

function dir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "printio-key-"));
}

describe("loadServerKey", () => {
  it("prefers PRINTIO_AGENT_ID / PRINTIO_AGENT_SECRET", async () => {
    expect(await loadServerKey({ storagePath: dir(), env: { PRINTIO_AGENT_ID: "a", PRINTIO_AGENT_SECRET: "b" } })).toBe("a.b");
  });

  it("is null when the agent was never registered here", async () => {
    expect(await loadServerKey({ storagePath: dir(), env: {} })).toBeNull();
  });

  it("reads the agent's fallback (AES-GCM) file", async () => {
    const d = dir();
    const key = randomBytes(32);
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([c.update(creds, "utf8"), c.final()]);
    writeFileSync(path.join(d, "agent-credentials.key"), key.toString("base64"));
    writeFileSync(
      path.join(d, "agent-credentials.json"),
      JSON.stringify({ version: "fallback-aesgcm-v1", iv: iv.toString("base64"), authTag: c.getAuthTag().toString("base64"), ciphertext: ct.toString("base64") }),
    );
    expect(await loadServerKey({ storagePath: d, env: {} })).toBe(KEY);
  });

  it("reads the agent's DPAPI file through the unprotect step", async () => {
    const d = dir();
    writeFileSync(path.join(d, "agent-credentials.json"), JSON.stringify({ version: "dpapi-v1", ciphertext: "QkxPQg==" }));
    const seen: string[] = [];
    const key = await loadServerKey({ storagePath: d, env: {}, unprotect: async (b) => (seen.push(b), creds) });
    expect(key).toBe(KEY);
    expect(seen).toEqual(["QkxPQg=="]);
  });
});

describe("createGatewayCredential", () => {
  it("uses the server key when there is one, else the shared secret, else refuses to start", async () => {
    expect((await createGatewayCredential({ sharedSecret: "s".repeat(32), load: async () => KEY })).current()).toBe(KEY);
    const shared = await createGatewayCredential({ sharedSecret: "s".repeat(32), load: async () => null });
    expect(shared.kind()).toBe("shared-secret");
    await expect(createGatewayCredential({ load: async () => null })).rejects.toThrow(/No server key/);
  });

  it("re-reads a rotated key on refresh, at most every 30 seconds", async () => {
    let t = 0;
    let value = "a.1";
    let reads = 0;
    const cred = await createGatewayCredential({ load: async () => (reads++, value), now: () => t });
    value = "a.2";
    await cred.refresh();
    expect(cred.current()).toBe("a.1");
    t = 31_000;
    await cred.refresh();
    expect(cred.current()).toBe("a.2");
    expect(reads).toBe(2);
  });
});
