/**
 * Word / Excel / PowerPoint / OpenDocument -> PDF with LibreOffice running headless, inside the PRINT AGENT (the limited
 * printio-svc account, firewalled from the LAN by docs/hardening/firewall-printio-svc.ps1), never inside the website, which
 * runs as SYSTEM. Used by convert-worker.ts; docs/PLAN-2026-12-08.md section 3.
 *
 * Safety:
 * - spawned with shell:false and a fixed argument list; the member's file is saved as "input.<ext>" in a fresh temporary
 *   folder, so no part of its name ever reaches the command line;
 * - a fresh LibreOffice profile per conversion (-env:UserInstallation), pre-set to macro security "very high" with macro
 *   execution disabled and untrusted links blocked (headless --convert-to does not run document macros anyway);
 * - a hard timeout (60 s) that kills the whole process tree (soffice.exe starts soffice.bin on Windows);
 * - one conversion at a time (the worker runs one job at a time; `gate` below also refuses a second concurrent call);
 * - the temporary folder (file, profile, PDF) is deleted afterwards, whatever happened;
 * - tools/self-host/install-extras.ps1 blocks soffice.exe / soffice.bin in Windows Firewall (in and out), so a document can never
 *   reach the network.
 * The PDF goes back to the website, which runs the same preflight/sanitize/Type 3 checks as on any uploaded PDF.
 *
 * Excel "fit all columns on one page": LibreOffice's PDF export has no filter option for it (it is the page-style setting
 * ScaleToPagesX, which only a macro or a UNO script can change, and macros stay off). Sheets print with the scaling saved in
 * the file; a member can set "Fit all columns on one page" in Excel's Page Setup before sharing.
 */

import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const OFFICE_EXTENSIONS = ["docx", "doc", "xlsx", "xls", "pptx", "ppt", "odt", "ods", "odp", "rtf"] as const;
export type OfficeExtension = (typeof OFFICE_EXTENSIONS)[number];

export const SOFFICE_TIMEOUT_MS = 60_000;
export const WINDOWS_DEFAULT_SOFFICE = "C:\\Program Files\\LibreOffice\\program\\soffice.exe";
export const MAX_PDF_BYTES = 100 * 1024 * 1024;

/** Codes only: the website turns them into words for the member (it owns all member-facing text). */
export type ConvertFailure = "not_installed" | "timeout" | "failed" | "not_office";
export type OfficeConvertResult = { ok: true; pdf: Uint8Array } | { ok: false; code: ConvertFailure; detail?: string };

export function isOfficeExtension(ext: unknown): ext is OfficeExtension {
  return typeof ext === "string" && (OFFICE_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * Magic bytes: ZIP for docx/xlsx/pptx/odt/ods/odp, an OLE compound file for doc/xls/ppt (Word also saves some .doc files as
 * RTF), "{\rtf" for rtf. A renamed file of another kind is refused before LibreOffice sees it.
 */
export function headerMatches(ext: OfficeExtension, head: Uint8Array): boolean {
  const b = (i: number) => head[i] ?? -1;
  const zip = b(0) === 0x50 && b(1) === 0x4b && b(2) === 0x03 && b(3) === 0x04;
  const ole = b(0) === 0xd0 && b(1) === 0xcf && b(2) === 0x11 && b(3) === 0xe0;
  const rtf = b(0) === 0x7b && b(1) === 0x5c && b(2) === 0x72 && b(3) === 0x74 && b(4) === 0x66;
  if (ext === "rtf") return rtf;
  if (ext === "doc" || ext === "xls" || ext === "ppt") return ole || rtf;
  return zip;
}

/** Where to look for soffice, in order: PRINTIO_SOFFICE_PATH, the standard Windows install folder, then "soffice" on PATH. */
export function sofficeCandidates(env: Record<string, string | undefined>, platform: NodeJS.Platform): string[] {
  const list: string[] = [];
  const configured = env.PRINTIO_SOFFICE_PATH?.trim();
  if (configured) list.push(configured);
  if (platform === "win32") list.push(WINDOWS_DEFAULT_SOFFICE);
  list.push("soffice");
  return list;
}

/** The first candidate that exists; a bare name (looked up on PATH at spawn time) is taken as is. */
export function resolveSoffice(candidates: string[], exists: (p: string) => boolean = existsSync): string {
  for (const c of candidates) {
    if (!path.isAbsolute(c) && !c.includes("/") && !c.includes("\\")) return c;
    if (exists(c)) return c;
  }
  return "soffice";
}

/** The fixed argument list. Every path here is one Printio made; nothing comes from the member. */
export function buildSofficeArgs(o: { profileDir: string; outDir: string; inputPath: string }): string[] {
  return [
    `-env:UserInstallation=${pathToFileURL(o.profileDir).href}`,
    "--headless",
    "--invisible",
    "--nodefault",
    "--nologo",
    "--nofirststartwizard",
    "--norestore",
    "--nolockcheck",
    "--convert-to",
    "pdf",
    "--outdir",
    o.outDir,
    o.inputPath,
  ];
}

export const SPAWN_OPTIONS: SpawnOptions = { shell: false, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] };

/** The fresh profile's settings: macro security "very high" (3), macros disabled, untrusted referer links blocked, no first-start wizard. */
export const PROFILE_REGISTRY = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="FirstStartWizardCompleted" oor:op="fuse"><value>true</value></prop></item>
</oor:items>
`;

export interface SofficeDeps {
  spawn: (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;
  /** Kills the process and its children. */
  killTree: (child: ChildProcess) => void;
  command: () => string;
  timeoutMs: number;
}

function defaultKillTree(child: ChildProcess): void {
  if (process.platform === "win32" && child.pid) {
    try {
      nodeSpawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { shell: false, windowsHide: true, stdio: "ignore" }).on("error", () => {});
      return;
    } catch {
      // fall through to a plain kill
    }
  }
  child.kill("SIGKILL");
}

export const defaultSofficeDeps: SofficeDeps = {
  spawn: nodeSpawn,
  killTree: defaultKillTree,
  command: () => resolveSoffice(sofficeCandidates(process.env, process.platform)),
  timeoutMs: SOFFICE_TIMEOUT_MS,
};

type RunOutcome = { outcome: "exited" | "not_installed" | "timeout" | "error"; code?: number | null; stderr: string };

/** Runs soffice once; resolves with how it ended. Never rejects. */
export function runSoffice(args: string[], deps: SofficeDeps): Promise<RunOutcome> {
  return new Promise((resolve) => {
    let stderr = "";
    let settled = false;
    const clock: { timer?: NodeJS.Timeout } = {};
    const finish = (r: Omit<RunOutcome, "stderr">) => {
      if (settled) return;
      settled = true;
      if (clock.timer) clearTimeout(clock.timer);
      resolve({ ...r, stderr });
    };
    let child: ChildProcess;
    try {
      child = deps.spawn(deps.command(), args, SPAWN_OPTIONS);
    } catch (err) {
      finish({ outcome: (err as NodeJS.ErrnoException)?.code === "ENOENT" ? "not_installed" : "error" });
      return;
    }
    clock.timer = setTimeout(() => {
      try {
        deps.killTree(child);
      } catch {
        /* the timeout answer stands either way */
      }
      finish({ outcome: "timeout" });
    }, deps.timeoutMs);
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < 4096) stderr += d.toString();
    });
    child.on("error", (err: NodeJS.ErrnoException) => finish({ outcome: err.code === "ENOENT" ? "not_installed" : "error" }));
    child.on("close", (code) => finish({ outcome: "exited", code }));
  });
}

let running = false;

export async function convertOfficeToPdf(bytes: Uint8Array, ext: OfficeExtension, deps: SofficeDeps = defaultSofficeDeps): Promise<OfficeConvertResult> {
  if (!headerMatches(ext, bytes)) return { ok: false, code: "not_office" };
  if (running) return { ok: false, code: "failed", detail: "another conversion is running" };
  running = true;
  const work = await mkdtemp(path.join(tmpdir(), "printio-convert-"));
  try {
    const profileDir = path.join(work, "profile");
    const outDir = path.join(work, "out");
    const inputPath = path.join(work, `input.${ext}`);
    await mkdir(path.join(profileDir, "user"), { recursive: true });
    await mkdir(outDir);
    await writeFile(path.join(profileDir, "user", "registrymodifications.xcu"), PROFILE_REGISTRY);
    await writeFile(inputPath, bytes);
    const run = await runSoffice(buildSofficeArgs({ profileDir, outDir, inputPath }), deps);
    if (run.outcome === "not_installed") return { ok: false, code: "not_installed" };
    if (run.outcome === "timeout") return { ok: false, code: "timeout" };
    const pdfPath = path.join(outDir, "input.pdf");
    const info = await stat(pdfPath).catch(() => null);
    if (run.outcome !== "exited" || !info || info.size === 0 || info.size > MAX_PDF_BYTES) {
      return { ok: false, code: "failed", detail: `outcome ${run.outcome}, exit ${String(run.code)}, ${run.stderr.slice(0, 300)}` };
    }
    const pdf = new Uint8Array(await readFile(pdfPath));
    if (new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-") return { ok: false, code: "failed", detail: "output is not a PDF" };
    return { ok: true, pdf };
  } finally {
    running = false;
    // soffice may hold its files for a moment after being killed on Windows: retry, and never let cleanup fail the job.
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  }
}
