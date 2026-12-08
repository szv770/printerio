import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  buildSofficeArgs,
  convertOfficeToPdf,
  headerMatches,
  resolveSoffice,
  sofficeCandidates,
  WINDOWS_DEFAULT_SOFFICE,
  type SofficeDeps,
} from "../src/soffice.js";

const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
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
    command: () => "soffice",
    timeoutMs: 1000,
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
  it("env path first, then the standard Windows folder, then PATH", () => {
    expect(sofficeCandidates({ PRINTIO_SOFFICE_PATH: "D:\\LO\\soffice.exe" }, "win32")).toEqual(["D:\\LO\\soffice.exe", WINDOWS_DEFAULT_SOFFICE, "soffice"]);
    expect(sofficeCandidates({}, "linux")).toEqual(["soffice"]);
  });
  it("skips paths that do not exist; falls back to soffice on PATH", () => {
    expect(resolveSoffice(["/nope/soffice", "/opt/lo/soffice", "soffice"], (p) => p === "/opt/lo/soffice")).toBe("/opt/lo/soffice");
    expect(resolveSoffice(["/nope/soffice", "soffice"], () => false)).toBe("soffice");
  });
});

describe("buildSofficeArgs", () => {
  it("is a fixed list: fresh profile, headless, no restore, no lock check, convert to pdf", () => {
    const args = buildSofficeArgs({ profileDir: "/tmp/w/profile", outDir: "/tmp/w/out", inputPath: "/tmp/w/input.docx" });
    expect(args[0]).toBe("-env:UserInstallation=file:///tmp/w/profile");
    expect(args).toEqual(expect.arrayContaining(["--headless", "--norestore", "--nolockcheck", "--nologo", "--nodefault"]));
    expect(args.slice(-5)).toEqual(["--convert-to", "pdf", "--outdir", "/tmp/w/out", "/tmp/w/input.docx"]);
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
