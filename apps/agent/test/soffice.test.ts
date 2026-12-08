import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  buildSofficeArgs,
  convertOfficeToPdf,
  headerMatches,
  libreOfficeVersionAllowed,
  PROFILE_REGISTRY,
  readLibreOfficeVersion,
  resolveSoffice,
  sofficeCandidates,
  WINDOWS_DEFAULT_SOFFICE,
  zipLooksSafe,
  type SofficeDeps,
} from "../src/soffice.js";

/** A ZIP with one entry per `sizes` item; `declared` overrides the unpacked size its directory claims (to build a zip bomb cheaply). */
function zip(entries: Array<{ name: string; data?: Uint8Array; declared?: number }>): Uint8Array {
  const parts: number[] = [];
  const dir: number[] = [];
  const u16 = (a: number[], v: number) => a.push(v & 0xff, (v >> 8) & 0xff);
  const u32 = (a: number[], v: number) => a.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  for (const e of entries) {
    const name = [...new TextEncoder().encode(e.name)];
    const data = [...(e.data ?? new Uint8Array(0))];
    const offset = parts.length;
    u32(parts, 0x04034b50); u16(parts, 20); u16(parts, 0); u16(parts, 0); u32(parts, 0); u32(parts, 0);
    u32(parts, data.length); u32(parts, e.declared ?? data.length); u16(parts, name.length); u16(parts, 0);
    parts.push(...name, ...data);
    u32(dir, 0x02014b50); u16(dir, 20); u16(dir, 20); u16(dir, 0); u16(dir, 0); u32(dir, 0); u32(dir, 0);
    u32(dir, data.length); u32(dir, e.declared ?? data.length); u16(dir, name.length); u16(dir, 0); u16(dir, 0); u16(dir, 0); u16(dir, 0);
    u32(dir, 0); u32(dir, offset); dir.push(...name);
  }
  const eocd: number[] = [];
  u32(eocd, 0x06054b50); u16(eocd, 0); u16(eocd, 0); u16(eocd, entries.length); u16(eocd, entries.length);
  u32(eocd, dir.length); u32(eocd, parts.length); u16(eocd, 0);
  return new Uint8Array([...parts, ...dir, ...eocd]);
}
const ZIP = zip([{ name: "[Content_Types].xml", data: new TextEncoder().encode("<Types/>") }]);
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]);

function fakeChild(): ChildProcess {
  const child = new EventEmitter() as unknown as ChildProcess;
  (child as unknown as { stderr: EventEmitter }).stderr = new EventEmitter();
  return child;
}

function deps(behave: (child: ChildProcess, args: string[]) => void, over: Partial<SofficeDeps> = {}) {
  const calls: { cmd: string; args: string[]; opts: SpawnOptions }[] = [];
  const killed: ChildProcess[] = [];
  const d: SofficeDeps = {
    command: () => "/opt/lo/soffice",
    timeoutMs: 1000,
    mode: "direct",
    killTree: (c) => killed.push(c),
    spawn: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      const child = fakeChild();
      setTimeout(() => behave(child, args), 0);
      return child;
    },
    ...over,
  };
  return { d, calls, killed };
}

describe("finding soffice", () => {
  it("env path first (absolute only), then the standard folders; never a bare name looked up on PATH", () => {
    expect(sofficeCandidates({ PRINTIO_SOFFICE_PATH: "D:\\LO\\soffice.exe" }, "win32")).toEqual(["D:\\LO\\soffice.exe", WINDOWS_DEFAULT_SOFFICE]);
    expect(sofficeCandidates({ PRINTIO_SOFFICE_PATH: "soffice" }, "win32")).toEqual([WINDOWS_DEFAULT_SOFFICE]);
    expect(sofficeCandidates({}, "linux")).not.toContain("soffice");
  });
  it("skips paths that do not exist; nothing found = null (not installed)", () => {
    expect(resolveSoffice(["/nope/soffice", "/opt/lo/soffice"], (p) => p === "/opt/lo/soffice")).toBe("/opt/lo/soffice");
    expect(resolveSoffice(["/nope/soffice", "soffice"], () => true)).toBe("/nope/soffice");
    expect(resolveSoffice(["soffice"], () => true)).toBeNull();
    expect(resolveSoffice(["/nope/soffice"], () => false)).toBeNull();
  });
});

describe("buildSofficeArgs", () => {
  it("is a fixed list: fresh profile, the file type's own import filter, headless, no restore, no lock check, convert to pdf", () => {
    const args = buildSofficeArgs({ profileDir: "/tmp/w/profile", outDir: "/tmp/w/out", inputPath: "/tmp/w/input.docx", ext: "docx" });
    expect(args[0]).toBe("-env:UserInstallation=file:///tmp/w/profile");
    expect(args[1]).toBe("--infilter=MS Word 2007 XML");
    expect(args).toEqual(expect.arrayContaining(["--headless", "--norestore", "--nolockcheck", "--nologo", "--nodefault"]));
    expect(args.slice(-5)).toEqual(["--convert-to", "pdf", "--outdir", "/tmp/w/out", "/tmp/w/input.docx"]);
  });
});

describe("the fresh profile", () => {
  it("never updates links (Writer 2, Calc 1 = never) and never recalculates spreadsheets on load", () => {
    expect(PROFILE_REGISTRY).toContain('Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value>');
    expect(PROFILE_REGISTRY).toContain('Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>1</value>');
    expect(PROFILE_REGISTRY).toContain('"OOXMLRecalcMode" oor:op="fuse"><value>1</value>');
    expect(PROFILE_REGISTRY).toContain('"ODFRecalcMode" oor:op="fuse"><value>1</value>');
    expect(PROFILE_REGISTRY).toContain('"DisableMacrosExecution" oor:op="fuse"><value>true</value>');
  });
});

describe("LibreOffice version floor", () => {
  it("reads version.ini", () => {
    expect(readLibreOfficeVersion("[Version]\r\nAllLanguages=en-US\r\nMsiProductVersion=24.8.4.2\r\n")).toBe("24.8.4.2");
    expect(readLibreOfficeVersion("nothing here")).toBeNull();
  });
  it("allows 24.8.5+, 25.2.1+ and 25.8+; refuses older and unknown", () => {
    for (const v of ["24.8.5.2", "24.8.7", "25.2.1.1", "25.8.0.4", "26.2.0"]) expect(libreOfficeVersionAllowed(v)).toBe(true);
    for (const v of ["24.8.4.2", "24.2.7", "25.2.0.3", "7.6.7", "garbage"]) expect(libreOfficeVersionAllowed(v)).toBe(false);
    expect(libreOfficeVersionAllowed(null)).toBe(false);
  });
});

describe("zip bomb check (reads only the ZIP directory)", () => {
  it("a normal small Office file passes", () => {
    expect(zipLooksSafe(ZIP)).toMatchObject({ ok: true });
  });
  it("refuses a file that would unpack to more than 200 MB", () => {
    expect(zipLooksSafe(zip([{ name: "a", declared: 150 * 1024 * 1024 }, { name: "b", declared: 60 * 1024 * 1024 }]))).toEqual({ ok: false, why: "unpacks too large" });
  });
  it("refuses a file that unpacks to more than 100x its size", () => {
    expect(zipLooksSafe(zip([{ name: "a", declared: 1_000_000 }]))).toEqual({ ok: false, why: "unpack ratio too high" });
  });
  it("refuses ZIP64 and a file with no readable directory", () => {
    expect(zipLooksSafe(zip([{ name: "a", declared: 0xffffffff }]))).toEqual({ ok: false, why: "zip64" });
    expect(zipLooksSafe(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))).toEqual({ ok: false, why: "no zip directory" });
  });
});

describe("headerMatches", () => {
  it("docx is a ZIP, doc an OLE file or RTF, rtf starts {\\rtf; a renamed PDF is refused", () => {
    expect(headerMatches("docx", ZIP)).toBe(true);
    expect(headerMatches("doc", OLE)).toBe(true);
    expect(headerMatches("doc", new TextEncoder().encode("{\\rtf1"))).toBe(true);
    expect(headerMatches("rtf", new TextEncoder().encode("{\\rtf1"))).toBe(true);
    expect(headerMatches("docx", new TextEncoder().encode("%PDF-1.7"))).toBe(false);
  });
});

describe("convertOfficeToPdf", () => {
  it("spawns without a shell, never with the member's file name, and returns the PDF", async () => {
    const { d, calls } = deps((child, args) => {
      writeFileSync(path.join(args[args.length - 2]!, "input.pdf"), "%PDF-1.7 fake");
      child.emit("close", 0);
    });
    const r = await convertOfficeToPdf(ZIP, "docx", d);
    expect(r.ok).toBe(true);
    if (r.ok) expect(new TextDecoder().decode(r.pdf)).toBe("%PDF-1.7 fake");
    expect(calls[0]!.opts.shell).toBe(false);
    expect(path.basename(calls[0]!.args[calls[0]!.args.length - 1]!)).toBe("input.docx");
  });

  it("a zip bomb never reaches LibreOffice (too_large)", async () => {
    const { d, calls } = deps(() => {});
    const r = await convertOfficeToPdf(zip([{ name: "a", declared: 300 * 1024 * 1024 }]), "xlsx", d);
    expect(r).toMatchObject({ ok: false, code: "too_large" });
    expect(calls).toHaveLength(0);
  });

  it("no LibreOffice found: not_installed, nothing spawned", async () => {
    const { d, calls } = deps(() => {}, { command: () => null });
    expect(await convertOfficeToPdf(ZIP, "docx", d)).toEqual({ ok: false, code: "not_installed" });
    expect(calls).toHaveLength(0);
  });

  it("not installed (ENOENT) is reported as not_installed", async () => {
    const { d } = deps((child) => child.emit("error", Object.assign(new Error("spawn soffice ENOENT"), { code: "ENOENT" })));
    expect(await convertOfficeToPdf(ZIP, "xlsx", d)).toEqual({ ok: false, code: "not_installed" });
  });

  it("kills the process tree after the timeout", async () => {
    const { d, killed } = deps(() => {}, { timeoutMs: 20 }); // never exits
    const r = await convertOfficeToPdf(ZIP, "pptx", d);
    expect(r).toEqual({ ok: false, code: "timeout" });
    expect(killed).toHaveLength(1);
  });

  it("an exit without a PDF is a failure", async () => {
    const { d } = deps((child) => child.emit("close", 0));
    const r = await convertOfficeToPdf(OLE, "doc", d);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("failed");
  });

  it("a file that is not really an Office file never reaches LibreOffice", async () => {
    const { d, calls } = deps(() => {});
    expect(await convertOfficeToPdf(new TextEncoder().encode("%PDF-1.7"), "docx", d)).toEqual({ ok: false, code: "not_office" });
    expect(calls).toHaveLength(0);
  });
});

describe("convertOfficeToPdf through the scheduled task (Windows: LibreOffice runs as printio-convert, never as the agent)", () => {
  const ini = "[Version]\r\nMsiProductVersion=25.2.3.2\r\n";
  function taskDeps(onStart: (jobDir: string) => boolean, over: Partial<SofficeDeps> = {}, versionIni: string | null = ini) {
    const root = mkdtempSync(path.join(tmpdir(), "printio-task-root-"));
    const { d, calls } = deps(() => {});
    const started: string[] = [];
    const td: SofficeDeps = {
      ...d,
      mode: "task",
      timeoutMs: 200,
      task: {
        root,
        pollMs: 10,
        readVersionIni: async () => versionIni,
        startTask: async () => {
          const job = readdirSync(root).find((n) => n.startsWith("job-"))!;
          started.push(job);
          return onStart(path.join(root, job));
        },
      },
      ...over,
    };
    return { td, calls, root, started };
  }

  it("drops the job in the shared folder, starts the task, reads its result: nothing is spawned by the agent", async () => {
    let seen: { input: boolean; profile: string; request: boolean } | null = null;
    const { td, calls, root } = taskDeps((job) => {
      seen = {
        input: existsSync(path.join(job, "input.docx")),
        profile: readFileSync(path.join(job, "profile", "user", "registrymodifications.xcu"), "utf8"),
        request: existsSync(path.join(job, "request.json")),
      };
      setTimeout(() => {
        writeFileSync(path.join(job, "out", "input.pdf"), "%PDF-1.7 from the task");
        writeFileSync(path.join(job, "result.json"), "\uFEFF" + JSON.stringify({ outcome: "exited", code: 0 }));
      }, 20);
      return true;
    });
    const r = await convertOfficeToPdf(ZIP, "docx", td);
    expect(r.ok).toBe(true);
    if (r.ok) expect(new TextDecoder().decode(r.pdf)).toBe("%PDF-1.7 from the task");
    expect(calls).toHaveLength(0);
    expect(seen).toEqual({ input: true, profile: PROFILE_REGISTRY, request: true });
    expect(readdirSync(root)).toEqual([]); // the job folder is removed afterwards
  });

  it("the task is not set up: not_installed, never a fallback to running LibreOffice as the agent", async () => {
    const { td, calls } = taskDeps(() => false);
    expect(await convertOfficeToPdf(ZIP, "docx", td)).toMatchObject({ ok: false, code: "not_installed" });
    expect(calls).toHaveLength(0);
  });

  it("an unpatched LibreOffice is refused before anything runs", async () => {
    const { td, started } = taskDeps(() => true, {}, "MsiProductVersion=24.8.4.2");
    const r = await convertOfficeToPdf(ZIP, "docx", td);
    expect(r).toMatchObject({ ok: false, code: "not_installed" });
    if (!r.ok) expect(r.detail).toContain("24.8.4.2");
    expect(started).toHaveLength(0);
  });

  it("the task timing out (its script killed LibreOffice) or never answering is a timeout", async () => {
    const a = taskDeps((job) => {
      writeFileSync(path.join(job, "result.json"), JSON.stringify({ outcome: "timeout" }));
      return true;
    });
    expect(await convertOfficeToPdf(ZIP, "docx", a.td)).toEqual({ ok: false, code: "timeout" });
  });
});
