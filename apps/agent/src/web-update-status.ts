/**
 * INTERIM (delete when the website moves to Cloudflare, phase H/J in docs/TARGET-ARCHITECTURE.md): the website runs on
 * this PC for now, and self-update.ts only STARTS its rebuild (tools/self-host/update-web.ps1, fire-and-forget). That
 * script's only record of how it went is a small status file; the heartbeat carries it to the cloud so an admin can
 * see the outcome on the print server page. Read-only, best effort, never throws, never blocks the heartbeat for long.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

export interface WebUpdateStatus {
  state: "building" | "done" | "failed";
  message: string;
  /** ISO time, or null when the file's time could not be read. */
  at: string | null;
}

const STATES = new Set(["building", "done", "failed"]);
const MAX_FILE_BYTES = 16 * 1024;
const MAX_MESSAGE = 500;

/** Same place update-web.ps1 writes to ($env:ProgramData\Printio\WebUpdate\status.json). */
export function webUpdateStatusPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.win32.join(env.ProgramData || "C:\\ProgramData", "Printio", "WebUpdate", "status.json");
}

/**
 * Parses the file's text. Windows PowerShell 5.1's `Set-Content -Encoding UTF8` starts the file with a byte-order mark,
 * and `Get-Date -Format s` has no time zone: it is this PC's local time, which `new Date()` reads as local here too.
 */
export function parseWebUpdateStatus(text: string): WebUpdateStatus | null {
  try {
    const raw: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const v = raw as Record<string, unknown>;
    if (typeof v.state !== "string" || !STATES.has(v.state)) return null;
    const message = typeof v.message === "string" ? v.message.replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE) : "";
    const time = typeof v.at === "string" ? new Date(v.at).getTime() : Number.NaN;
    return { state: v.state as WebUpdateStatus["state"], message, at: Number.isNaN(time) ? null : new Date(time).toISOString() };
  } catch {
    return null;
  }
}

export interface ReadWebUpdateOptions {
  platform?: string;
  filePath?: string;
  read?: (file: string) => Promise<Buffer>;
}

/** The rebuild status on this PC, or null (not Windows, no rebuild ever ran, unreadable, or not the expected shape). */
export async function readWebUpdateStatus(options: ReadWebUpdateOptions = {}): Promise<WebUpdateStatus | null> {
  if ((options.platform ?? process.platform) !== "win32") return null;
  try {
    const bytes = await (options.read ?? ((f) => readFile(f)))(options.filePath ?? webUpdateStatusPath());
    if (bytes.length > MAX_FILE_BYTES) return null;
    return parseWebUpdateStatus(bytes.toString("utf8"));
  } catch {
    return null;
  }
}
