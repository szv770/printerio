import { hasHebrew, paragraphDirection, visualRuns, type Direction } from "@/lib/booklet/bidi";

/**
 * A plain text file laid out in lines and pages: pure (the width of a piece of text comes from `measure`), so it is tested
 * without a font. Every line of the file is a paragraph with its own direction (Hebrew -> right to left); long paragraphs wrap
 * at spaces, and a word wider than the line is broken by letters. Tabs become four spaces; leading indentation is kept.
 */

export interface TextLine {
  /** Logical order (as typed). */
  text: string;
  dir: Direction;
}

/** Bytes of a .txt file -> text: UTF-8 (with or without BOM), UTF-16 with a BOM, else Windows Hebrew (cp1255, old Notepad files). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("windows-1255").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

/** Control characters other than tab and line breaks would draw as boxes; form feed starts a new page in many text files, a line here. */
function clean(line: string): string {
  return line.replace(/\t/g, "    ").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

export function wrapParagraph(paragraph: string, maxWidth: number, measure: (s: string) => number): string[] {
  const text = clean(paragraph).replace(/\s+$/, "");
  if (text === "") return [""];
  // Tokens keep their spaces, so indentation and double spaces survive; spaces at a break are dropped.
  const tokens = text.match(/\s+|\S+/g) ?? [];
  const lines: string[] = [];
  let line = "";
  for (const token of tokens) {
    const candidate = line + token;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (/^\s+$/.test(token)) {
      // A space that does not fit ends the line.
      lines.push(line);
      line = "";
      continue;
    }
    if (line.trim() !== "") lines.push(line.replace(/\s+$/, ""));
    let rest = line.trim() === "" ? line + token : token;
    while (measure(rest) > maxWidth && Array.from(rest).length > 1) {
      const chars = Array.from(rest);
      let cut = chars.length - 1;
      while (cut > 1 && measure(chars.slice(0, cut).join("")) > maxWidth) cut--;
      lines.push(chars.slice(0, cut).join(""));
      rest = chars.slice(cut).join("");
    }
    line = rest;
  }
  if (line !== "" || lines.length === 0) lines.push(line.replace(/\s+$/, ""));
  return lines;
}

export function layoutText(text: string, o: { maxWidth: number; linesPerPage: number; measure: (s: string) => number }): TextLine[][] {
  const pages: TextLine[][] = [];
  let page: TextLine[] = [];
  const paragraphs = text.replace(/^﻿/, "").split(/\r\n|\r|\n|\f/);
  // A trailing newline at the end of the file is not an extra blank line.
  if (paragraphs.length > 1 && paragraphs[paragraphs.length - 1] === "") paragraphs.pop();
  for (const paragraph of paragraphs) {
    const dir = paragraphDirection(paragraph);
    for (const line of wrapParagraph(paragraph, o.maxWidth, o.measure)) {
      page.push({ text: line, dir });
      if (page.length >= o.linesPerPage) {
        pages.push(page);
        page = [];
      }
    }
  }
  if (page.length > 0 || pages.length === 0) pages.push(page);
  return pages;
}

/**
 * The pieces of a line left to right, each with the string to hand the font. The font library reverses every Hebrew run
 * itself (it expects logical order), so a Hebrew run is handed over reversed; the same trick as lib/booklet/frontmatter.ts.
 */
export function drawablePieces(line: TextLine): string[] {
  return visualRuns(line.text, line.dir).map((r) => (r.rtl && hasHebrew(r.text) ? Array.from(r.text).reverse().join("") : r.text));
}
