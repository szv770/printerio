import { describe, expect, it } from "vitest";
import { printerAccess } from "./access";

describe("printerAccess", () => {
  it("an open printer: everyone prints", () => {
    expect(printerAccess({ accessMode: "everyone", visibleToAll: false, isOrgAdmin: false, onList: false })).toBe("print");
    expect(printerAccess({ accessMode: undefined, visibleToAll: undefined, isOrgAdmin: false, onList: false })).toBe("print");
  });
  it("restricted: admins and the list print; others see it only when visible_to_all", () => {
    const r = { accessMode: "restricted", visibleToAll: false };
    expect(printerAccess({ ...r, isOrgAdmin: true, onList: false })).toBe("print");
    expect(printerAccess({ ...r, isOrgAdmin: false, onList: true })).toBe("print");
    expect(printerAccess({ ...r, isOrgAdmin: false, onList: false })).toBe("hidden");
    expect(printerAccess({ ...r, visibleToAll: true, isOrgAdmin: false, onList: false })).toBe("see");
  });
});
