import { describe, expect, it } from "vitest";
import { fileKind, officeExtensionOf, pdfNameFor } from "./file-kind";

describe("fileKind", () => {
  it.each([
    ["a.pdf", "", "pdf"],
    ["scan", "", "pdf"], // nameless and typeless: the %PDF- check decides
    ["IMG_0001.HEIC", "", "image"],
    ["photo", "image/webp", "image"],
    ["notes.txt", "", "text"],
    ["Report.DOCX", "application/octet-stream", "office"],
    ["x", "application/vnd.ms-powerpoint", "office"],
    ["clip.mov", "video/quicktime", null],
    ["data.csv", "text/csv", null],
  ])("%s (%s) -> %s", (name, type, kind) => {
    expect(fileKind({ name, type })).toBe(kind);
  });
});

it("officeExtensionOf uses the name, then the type", () => {
  expect(officeExtensionOf({ name: "a.xls", type: "" })).toBe("xls");
  expect(officeExtensionOf({ name: "a", type: "application/vnd.oasis.opendocument.text" })).toBe("odt");
});

it("pdfNameFor", () => {
  expect(pdfNameFor("Holiday.HEIC")).toBe("Holiday.pdf");
  expect(pdfNameFor(".docx")).toBe("document.pdf");
});
