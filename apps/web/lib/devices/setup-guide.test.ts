import { describe, expect, it } from "vitest";
import { deviceHostname, generateDeviceToken } from "@printio/shared/device-token";
import { automaticName, codeFor, detectSetup, likelyCauses, setupScreens, shortCode, type SetupKind } from "./setup-guide";

const HOST = "u-abc.example.com";

describe("setup guide", () => {
  it("gives each kind its one code", () => {
    expect(codeFor("android", HOST)).toBe(HOST);
    expect(codeFor("iphone", HOST)).toBe(HOST);
    expect(codeFor("windows", HOST)).toBe(`https://${HOST}/ipp/print`);
    expect(codeFor("chromebook", HOST)).toBe(`${HOST}:443`);
    expect(codeFor("mac", HOST)).toBe(`lpadmin -p Printio -E -v ipps://${HOST}/ipp/print -m everywhere`);
    expect(shortCode(HOST, 5)).toBe("u-abc…");
  });
  it("keeps the Chromebook address within its 63 character box", () => {
    // A made-up domain as long as a real one; the box leaves room for a base domain of up to 17 characters.
    for (const domain of ["example.com", "print.example.org"]) {
      expect(codeFor("chromebook", deviceHostname(generateDeviceToken(), domain)).length).toBeLessThanOrEqual(63);
    }
  });
  it("tells an iPad from a Mac by touch", () => {
    expect(detectSetup("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 5)).toBe("ipad");
    expect(detectSetup("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 0)).toBe("mac");
    expect(detectSetup("Mozilla/5.0 (X11; CrOS x86_64)")).toBe("chromebook");
    expect(detectSetup("Mozilla/5.0 (X11; Linux x86_64)")).toBe("other");
  });
  it("names the device from the person", () => {
    expect(automaticName("Dana Kaplan", "iPhone", [])).toBe("Dana's iPhone");
    expect(automaticName("Dana", "iPhone", ["Dana's iPhone", "Dana's iPhone 2"])).toBe("Dana's iPhone 3");
    expect(automaticName(null, "phone", [])).toBe("My phone");
  });
  it("draws a picture for every step except on a Mac, and never tests the connection as a step", () => {
    for (const kind of ["iphone", "android", "windows", "chromebook", "mac"] as SetupKind[]) {
      const screens = setupScreens(kind);
      for (const s of screens.flatMap((x) => x.steps)) expect(!!s.picture).toBe(kind !== "mac");
      expect(JSON.stringify(screens).toLowerCase()).not.toContain("connection");
    }
  });
  it("lists the likeliest cause first", () => {
    expect(likelyCauses("chromebook")[0]!.title).toBe("Protocol still says IPP");
    expect(likelyCauses("windows")[0]!.title).toBe("Device type was not IPP Device");
  });
});
