import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { toFactoryUrl } = await import("./pdfjs-server");

describe("toFactoryUrl", () => {
  it("turns a Windows folder into the forward-slash form pdf.js accepts (it rejects a trailing backslash)", () => {
    expect(toFactoryUrl("C:\\Users\\MLM Office\\printerio\\node_modules\\pdfjs-dist\\wasm")).toBe(
      "C:/Users/MLM Office/printerio/node_modules/pdfjs-dist/wasm/",
    );
  });
  it("keeps a POSIX folder and adds exactly one trailing slash", () => {
    expect(toFactoryUrl("/srv/app/wasm")).toBe("/srv/app/wasm/");
    expect(toFactoryUrl("/srv/app/wasm/")).toBe("/srv/app/wasm/");
  });
});
