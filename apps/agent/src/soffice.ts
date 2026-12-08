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
 *   reach the network;
 * - ON WINDOWS LibreOffice never runs as printio-svc: the agent drops the job in a shared folder and starts the scheduled task
 *   "\Printio\Convert", which runs tools/self-host/convert-one.ps1 as the separate low-rights account printio-convert (it
 *   cannot read the agent's credential store or the website's keys), inside a Windows Job Object with a memory cap. No task
 *   set up = no conversion ("not installed"), never a fallback to printio-svc (security review H1, 2026-12-08);
 * - LibreOffice older than the patched versions is refused (MIN_LIBREOFFICE: CVE-2024-12425/12426, CVE-2025-1080);
 * - ZIP-based files (docx/xlsx/pptx/odt/ods/odp) are refused when they unpack to more than 200 MB or more than 100x their size
 *   (zip bombs), and each file type is opened with its own import filter only (--infilter), so a renamed file cannot pick
 *   another importer (review M2);
 * - links to other files are never updated and spreadsheets are never recalculated on load (review M3);
 * - only absolute soffice paths are used, never a bare name looked up on PATH (review L6).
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
export type ConvertFailure = "not_installed" | "timeout" | "failed" | "not_office" | "too_large";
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

/** Absolute on either system ("C:\\..." is absolute for the Windows agent even when tests run on Linux). */
const isAbsolutePath = (p: string): boolean => path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p);

/** Where to look for soffice, in order: PRINTIO_SOFFICE_PATH (absolute only), then the standard install folders. Never a bare name. */
export function sofficeCandidates(env: Record<string, string | undefined>, platform: NodeJS.Platform): string[] {
  const list: string[] = [];
  const configured = env.PRINTIO_SOFFICE_PATH?.trim();
  if (configured && isAbsolutePath(configured)) list.push(configured);
  if (platform === "win32") list.push(WINDOWS_DEFAULT_SOFFICE);
  else list.push("/usr/bin/soffice", "/usr/lib/libreoffice/program/soffice", "/opt/libreoffice/program/soffice");
  return list;
}

/** The first candidate that exists and is an absolute path; null = not installed (nothing is looked up on PATH). */
export function resolveSoffice(candidates: string[], exists: (p: string) => boolean = existsSync): string | null {
  for (const c of candidates) if (isAbsolutePath(c) && exists(c)) return c;
  return null;
}

/** The only import filter each file type may use (LibreOffice filter names). */
export const IMPORT_FILTERS: Record<OfficeExtension, string> = {
  docx: "MS Word 2007 XML",
  doc: "MS Word 97",
  xlsx: "Calc MS Excel 2007 XML",
  xls: "MS Excel 97",
  pptx: "Impress MS PowerPoint 2007 XML",
  ppt: "MS PowerPoint 97",
  odt: "writer8",
  ods: "calc8",
  odp: "impress8",
  rtf: "Rich Text Format",
};

/** Refuse LibreOffice older than this (24.8.5 / 25.2.1 fix CVE-2025-1080; 24.8.4 fixes CVE-2024-12425/12426). */
export const MIN_LIBREOFFICE = "24.8.5";

/** "24.8.4.2" -> [24, 8, 4, 2]; null when it does not look like a version. */
export function parseVersion(v: string): number[] | null {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(v.trim());
  return m ? [m[1], m[2], m[3] ?? "0", m[4] ?? "0"].map(Number) : null;
}

/** Patched? 24.8.5+, 25.2.1+, and anything from 25.8 on. Unknown = no. */
export function libreOfficeVersionAllowed(v: string | null): boolean {
  const p = v ? parseVersion(v) : null;
  if (!p) return false;
  const [maj, min, patch] = p as [number, number, number];
  const at = (a: number, b: number) => maj > a || (maj === a && min > b);
  if (at(25, 2)) return true;
  if (maj === 25 && min === 2) return patch >= 1;
  if (maj === 24 && min === 8) return patch >= 5;
  return false;
}

/** The version from LibreOffice's program\\version.ini (Windows: "MsiProductVersion=24.8.4.2"); null when unreadable. */
export function readLibreOfficeVersion(iniText: string): string | null {
  const m = /^\s*(?:MsiProductVersion|ProductVersion)\s*=\s*([0-9][0-9.]*)\s*$/im.exec(iniText);
  return m ? m[1]! : null;
}

/** ZIP limits: the file may unpack to at most this much in total, and at most this many times its own size. */
export const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;
export const MAX_ZIP_RATIO = 100;
const ZIP_EXTS: ReadonlySet<OfficeExtension> = new Set(["docx", "xlsx", "pptx", "odt", "ods", "odp"]);

/**
 * Reads the ZIP's central directory (never unpacks anything) and adds up the declared unpacked sizes. Refuses ZIP64 (Office
 * files never need it), an unreadable directory, more than 10,000 entries, and anything over the limits above. A lying
 * directory cannot get past LibreOffice's own reading, which the memory cap on Windows bounds as well.
 */
export function zipLooksSafe(bytes: Uint8Array): { ok: true; unpacked: number } | { ok: false; why: string } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.length;
  let eocd = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { ok: false, why: "no zip directory" };
  const entries = dv.getUint16(eocd + 10, true);
  const dirSize = dv.getUint32(eocd + 12, true);
  const dirOffset = dv.getUint32(eocd + 16, true);
  if (entries === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) return { ok: false, why: "zip64" };
  if (entries > 10_000) return { ok: false, why: "too many entries" };
  if (dirOffset + dirSize > eocd) return { ok: false, why: "bad zip directory" };
  let p = dirOffset;
  let total = 0;
  for (let k = 0; k < entries; k++) {
    if (p + 46 > eocd || dv.getUint32(p, true) !== 0x02014b50) return { ok: false, why: "bad zip entry" };
    const unpacked = dv.getUint32(p + 24, true);
    if (unpacked === 0xffffffff) return { ok: false, why: "zip64" };
    total += unpacked;
    if (total > MAX_UNZIPPED_BYTES) return { ok: false, why: "unpacks too large" };
    p += 46 + dv.getUint16(p + 28, true) + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  if (total > MAX_ZIP_RATIO * Math.max(1, n)) return { ok: false, why: "unpack ratio too high" };
  return { ok: true, unpacked: total };
}

/** The fixed argument list. Every path here is one Printio made; nothing comes from the member. */
export function buildSofficeArgs(o: { profileDir: string; outDir: string; inputPath: string; ext: OfficeExtension }): string[] {
  return [
    `-env:UserInstallation=${pathToFileURL(o.profileDir).href}`,
    `--infilter=${IMPORT_FILTERS[o.ext]}`,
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

/** The fresh profile's settings: macro security "very high" (3), macros disabled, untrusted referer links blocked, no first-start wizard, links never updated (Writer 2 = never, Calc 1 = never), spreadsheets never recalculated on load (1 = never). Values from officecfg Writer.xcs / Calc.xcs. */
export const PROFILE_REGISTRY = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="FirstStartWizardCompleted" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>1</value></prop></item>
</oor:items>
`;

export interface SofficeDeps {
  spawn: (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;
  /** Kills the process and its children. */
  killTree: (child: ChildProcess) => void;
  /** The soffice to run (absolute), or null when LibreOffice is not installed. */
  command: () => string | null;
  timeoutMs: number;
  /** "task" (Windows): run through the scheduled task as printio-convert. "direct": spawn here (development and tests). */
  mode: "direct" | "task";
  task?: TaskDeps;
}

/** The scheduled-task path (Windows). tools/self-host/convert-one.ps1 is the other half; install-extras.ps1 sets both up. */
export interface TaskDeps {
  /** The shared drop folder (printio-svc and printio-convert may both write there; nobody else). */
  root: string;
  /** Starts "\\Printio\\Convert". false = the task is not set up (or this account may not start it). */
  startTask: () => Promise<boolean>;
  /** LibreOffice's version.ini text, null when unreadable. */
  readVersionIni: (programDir: string) => Promise<string | null>;
  /** How often to look for the task's result.json. */
  pollMs: number;
}

export const CONVERT_TASK_NAME = "\\Printio\\Convert";
export const WINDOWS_CONVERT_ROOT = "C:\\ProgramData\\Printio\\convert";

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

function startConvertTask(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = nodeSpawn("schtasks", ["/Run", "/TN", CONVERT_TASK_NAME], { shell: false, windowsHide: true, stdio: "ignore" });
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

export const defaultSofficeDeps: SofficeDeps = {
  spawn: nodeSpawn,
  killTree: defaultKillTree,
  command: () => resolveSoffice(sofficeCandidates(process.env, process.platform)),
  timeoutMs: SOFFICE_TIMEOUT_MS,
  mode: process.platform === "win32" ? "task" : "direct",
  task: {
    root: process.env.PRINTIO_CONVERT_ROOT?.trim() || WINDOWS_CONVERT_ROOT,
    startTask: startConvertTask,
    readVersionIni: (dir) => readFile(path.join(dir, "version.ini"), "latin1").catch(() => null),
    pollMs: 300,
  },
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
      const cmd = deps.command();
      if (!cmd) {
        finish({ outcome: "not_installed" });
        return;
      }
      child = deps.spawn(cmd, args, SPAWN_OPTIONS);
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

/**
 * Waits for the scheduled task's result.json in `work` (written by convert-one.ps1 as printio-convert). The script enforces the
 * timeout and kills LibreOffice itself (this account may not kill another account's processes); the extra 30 s covers the
 * task starting. Never rejects.
 */
async function runViaTask(work: string, deps: SofficeDeps): Promise<RunOutcome> {
  const task = deps.task;
  if (!task) return { outcome: "not_installed", stderr: "no task settings" };
  await writeFile(path.join(work, "request.json"), JSON.stringify({ v: 1 }));
  if (!(await task.startTask())) return { outcome: "not_installed", stderr: "the Printio\\Convert task is not set up (run install-extras.ps1)" };
  const deadline = Date.now() + deps.timeoutMs + 30_000;
  while (Date.now() < deadline) {
    const text = await readFile(path.join(work, "result.json"), "utf8").catch(() => null);
    if (text) {
      try {
        const r = JSON.parse(text.replace(/^\uFEFF/, "")) as { outcome?: unknown; code?: unknown; stderr?: unknown };
        const outcome = r.outcome === "exited" || r.outcome === "timeout" ? r.outcome : "error";
        return { outcome, code: typeof r.code === "number" ? r.code : null, stderr: typeof r.stderr === "string" ? r.stderr.slice(0, 4096) : "" };
      } catch {
        // half-written: read again on the next round
      }
    }
    await new Promise((r) => setTimeout(r, task.pollMs));
  }
  return { outcome: "timeout", stderr: "the conversion task did not answer in time" };
}

export async function convertOfficeToPdf(bytes: Uint8Array, ext: OfficeExtension, deps: SofficeDeps = defaultSofficeDeps): Promise<OfficeConvertResult> {
  if (!headerMatches(ext, bytes)) return { ok: false, code: "not_office" };
  if (ZIP_EXTS.has(ext)) {
    const z = zipLooksSafe(bytes);
    if (!z.ok) return { ok: false, code: z.why === "unpacks too large" || z.why === "unpack ratio too high" ? "too_large" : "not_office", detail: z.why };
  }
  if (running) return { ok: false, code: "failed", detail: "another conversion is running" };
  running = true;
  let work: string | null = null;
  try {
    const soffice = deps.command();
    if (!soffice) return { ok: false, code: "not_installed" };
    if (deps.mode === "task") {
      if (!deps.task) return { ok: false, code: "not_installed", detail: "no task settings" };
      const version = readLibreOfficeVersion((await deps.task.readVersionIni(path.dirname(soffice))) ?? "");
      if (!libreOfficeVersionAllowed(version)) {
        return { ok: false, code: "not_installed", detail: `LibreOffice ${version ?? "(unknown version)"} is older than ${MIN_LIBREOFFICE}: update it (install-extras.ps1)` };
      }
    }
    work = await mkdtemp(path.join(deps.mode === "task" && deps.task ? deps.task.root : tmpdir(), deps.mode === "task" ? "job-" : "printio-convert-"));
    const profileDir = path.join(work, "profile");
    const outDir = path.join(work, "out");
    const inputPath = path.join(work, `input.${ext}`);
    await mkdir(path.join(profileDir, "user"), { recursive: true });
    await mkdir(outDir);
    await writeFile(path.join(profileDir, "user", "registrymodifications.xcu"), PROFILE_REGISTRY);
    await writeFile(inputPath, bytes);
    const run = deps.mode === "task" ? await runViaTask(work, deps) : await runSoffice(buildSofficeArgs({ profileDir, outDir, inputPath, ext }), deps);
    if (run.outcome === "not_installed") return { ok: false, code: "not_installed", ...(run.stderr ? { detail: run.stderr } : {}) };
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
    if (work) await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  }
}
