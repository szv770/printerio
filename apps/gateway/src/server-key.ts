import { spawn } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The print server's own key: the same `agentId.deviceSecret` the Printio agent on this PC uses. The gateway signs in
 * to the web app with it, so the web app only lets it touch this server's school and refuses it the moment the
 * server is revoked. Read from the agent's stored credentials (apps/agent/src/secure-storage.ts: the same file name,
 * folder and two formats), or from PRINTIO_AGENT_ID / PRINTIO_AGENT_SECRET when those are set.
 *
 * The agent's folder is locked to SYSTEM + Administrators; the gateway service runs as LocalSystem, so it can read
 * it. The DPAPI blob is LocalMachine-scoped, so any process on this PC that can read the file can decrypt it.
 */

const CREDENTIALS_FILENAME = "agent-credentials.json";
const FALLBACK_KEY_FILENAME = "agent-credentials.key";

/** Same default as apps/agent/src/config.ts defaultLocalStoragePath(). */
export function defaultAgentStoragePath(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return path.join(process.env.ProgramData || "C:\\ProgramData", "Printio", "Agent");
  return path.join(os.homedir(), ".printio-agent-data");
}

const UNPROTECT_PS1 = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$b64 = [Console]::In.ReadToEnd().Trim()
$bytes = [Convert]::FromBase64String($b64)
$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::LocalMachine)
[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($plain))
`;

/** Decrypts a DPAPI blob; the ciphertext goes over stdin, never the command line. */
export function dpapiUnprotect(ciphertextB64: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(UNPROTECT_PS1, "utf16le").toString("base64");
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), 15_000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && out) resolve(out);
      else reject(new Error(`DPAPI unprotect failed (exit ${code}): ${err.slice(0, 300)}`));
    });
    child.stdin.end(ciphertextB64);
  });
}

export interface LoadServerKeyOptions {
  storagePath: string;
  env?: NodeJS.ProcessEnv;
  unprotect?: (ciphertextB64: string) => Promise<string>;
}

/** Returns `agentId.deviceSecret`, or null when this PC has no registered agent (the caller then falls back). */
export async function loadServerKey(opts: LoadServerKeyOptions): Promise<string | null> {
  const env = opts.env ?? process.env;
  const envId = env.PRINTIO_AGENT_ID?.trim();
  const envSecret = env.PRINTIO_AGENT_SECRET?.trim();
  if (envId && envSecret) return `${envId}.${envSecret}`;

  const file = path.join(opts.storagePath, CREDENTIALS_FILENAME);
  if (!existsSync(file)) return null;
  const stored = JSON.parse(readFileSync(file, "utf8")) as
    | { version: "dpapi-v1"; ciphertext: string }
    | { version: "fallback-aesgcm-v1"; iv: string; authTag: string; ciphertext: string };

  let plain: string;
  if (stored.version === "dpapi-v1") {
    plain = await (opts.unprotect ?? dpapiUnprotect)(stored.ciphertext);
  } else if (stored.version === "fallback-aesgcm-v1") {
    const key = Buffer.from(readFileSync(path.join(opts.storagePath, FALLBACK_KEY_FILENAME), "utf8"), "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(stored.iv, "base64"));
    decipher.setAuthTag(Buffer.from(stored.authTag, "base64"));
    plain = Buffer.concat([decipher.update(Buffer.from(stored.ciphertext, "base64")), decipher.final()]).toString("utf8");
  } else {
    throw new Error("unknown agent credentials format");
  }
  const creds = JSON.parse(plain) as { agentId?: string; deviceSecret?: string };
  if (!creds.agentId || !creds.deviceSecret) return null;
  return `${creds.agentId}.${creds.deviceSecret}`;
}

/**
 * What the gateway sends as its bearer credential. Prefers the server key; falls back to the old shared secret
 * (kept for one release as the rollback path). `refresh()` re-reads the key, for when the agent rotated it.
 */
export interface GatewayCredential {
  current(): string;
  kind(): "server-key" | "shared-secret";
  refresh(): Promise<void>;
}

export async function createGatewayCredential(opts: {
  sharedSecret?: string;
  load: () => Promise<string | null>;
  onWarn?: (msg: string, fields?: Record<string, unknown>) => void;
  now?: () => number;
}): Promise<GatewayCredential> {
  const warn = opts.onWarn ?? (() => {});
  const now = opts.now ?? Date.now;
  let key: string | null = null;
  let lastRefresh = 0;
  const read = async (): Promise<void> => {
    lastRefresh = now();
    try {
      key = (await opts.load()) ?? key;
    } catch (err) {
      warn("could not read this server's key; using the shared secret if one is set", { error: err instanceof Error ? err.message : String(err) });
    }
  };
  await read();
  if (!key && !opts.sharedSecret) {
    throw new Error("No server key found (register the Printio agent on this PC first) and no GATEWAY_SHARED_SECRET is set.");
  }
  return {
    current: () => key ?? (opts.sharedSecret as string),
    kind: () => (key ? "server-key" : "shared-secret"),
    async refresh() {
      if (now() - lastRefresh < 30_000) return; // at most every 30 s, whatever a flood of 401s does
      await read();
    },
  };
}
