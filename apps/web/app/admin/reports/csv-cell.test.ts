import { describe, expect, it } from "vitest";
import { csvCell } from "./ExportCsvButton";

describe("csvCell", () => {
  it("makes formula-looking cells text", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("+1+2")).toBe("'+1+2");
  });
  it("leaves names and plain numbers alone", () => {
    expect(csvCell("Ann Lee")).toBe("Ann Lee");
    expect(csvCell("-3")).toBe("-3");
    expect(csvCell("-1.50")).toBe("-1.50");
  });
});
