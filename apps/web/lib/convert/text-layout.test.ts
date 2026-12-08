import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { decodeText, drawablePieces, layoutText, wrapParagraph } from "./text-layout";
import { textToPdf } from "./text-to-pdf";

/** Every character is 1 unit wide: widths are character counts. */
const measure = (s: string) => Array.from(s).length;

describe("wrapParagraph", () => {
  it("wraps at spaces and keeps words whole", () => {
    expect(wrapParagraph("the quick brown fox jumps", 10, measure)).toEqual(["the quick", "brown fox", "jumps"]);
  });
  it("keeps leading indentation and turns tabs into four spaces", () => {
    expect(wrapParagraph("\tindented", 20, measure)).toEqual(["    indented"]);
  });
  it("breaks a word longer than the line by letters", () => {
    expect(wrapParagraph("abcdefghij", 4, measure)).toEqual(["abcd", "efgh", "ij"]);
  });
  it("an empty line stays one blank line", () => {
    expect(wrapParagraph("", 10, measure)).toEqual([""]);
  });
});

describe("layoutText", () => {
  it("one paragraph per line of the file, each with its own direction; pages fill up", () => {
    const pages = layoutText("Hello\nשלום עולם\n\nend\n", { maxWidth: 40, linesPerPage: 3, measure });
    expect(pages).toEqual([
      [
        { text: "Hello", dir: "ltr" },
        { text: "שלום עולם", dir: "rtl" },
        { text: "", dir: "ltr" },
      ],
      [{ text: "end", dir: "ltr" }],
    ]);
  });
  it("a long Hebrew paragraph wraps in reading order: the first words are on the first line", () => {
    const pages = layoutText("אחת שתיים שלוש ארבע", { maxWidth: 9, linesPerPage: 10, measure });
    expect(pages[0]).toEqual([
      { text: "אחת שתיים", dir: "rtl" },
      { text: "שלוש ארבע", dir: "rtl" },
    ]);
  });
  it("an empty file is one empty page", () => {
    expect(layoutText("", { maxWidth: 10, linesPerPage: 5, measure })).toEqual([[{ text: "", dir: "ltr" }]]);
  });
});

describe("drawablePieces", () => {
  it("a Hebrew line with an English word: pieces left to right, Hebrew handed to the font reversed (it reverses again)", () => {
    // Logical "שלום world": right to left, the Hebrew word is at the right edge, "world" to its left.
    const pieces = drawablePieces({ text: "שלום world", dir: "rtl" });
    expect(pieces).toEqual(["world", "שלום "]);
  });
  it("plain English is drawn as typed", () => {
    expect(drawablePieces({ text: "Hello world", dir: "ltr" })).toEqual(["Hello world"]);
  });
});

describe("decodeText", () => {
  it("reads UTF-8, and falls back to Windows Hebrew for old Notepad files", () => {
    expect(decodeText(new TextEncoder().encode("שלום"))).toBe("שלום");
    expect(decodeText(new Uint8Array([0xf9, 0xec, 0xe5, 0xed]))).toBe("שלום"); // cp1255
  });
});

describe("textToPdf", () => {
  it("makes Letter pages, more of them for a long file", async () => {
    const short = await PDFDocument.load(await textToPdf(new TextEncoder().encode("Hello\nשלום עולם\n")));
    expect(short.getPageCount()).toBe(1);
    expect(short.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    const long = await PDFDocument.load(await textToPdf(new TextEncoder().encode("line\n".repeat(120))));
    expect(long.getPageCount()).toBe(3); // 45 lines a page
  });
});
