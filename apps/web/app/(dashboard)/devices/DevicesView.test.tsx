// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("./actions", () => ({ addDeviceAction: vi.fn(), startOverAction: vi.fn(), revokeDeviceAction: vi.fn(), deleteDeviceAction: vi.fn(), reportIssueAction: vi.fn() }));
vi.mock("./ConnectionTest", () => ({ ConnectionTest: () => <button>Test my connection</button> }));
vi.mock("@/components/home/AutoRefresh", () => ({ AutoRefresh: () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/devices", useRouter: () => ({ refresh: () => {} }) }));

import { DevicesView, type DeviceItem, type SetupApi } from "./DevicesView";
import { codeFor, type SetupKind } from "@/lib/devices/setup-guide";

const HOST = "u-secret234567.example.com";
const UA: Record<SetupKind, string> = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)",
  android: "Mozilla/5.0 (Linux; Android 16; Pixel 8) Mobile",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  chromebook: "Mozilla/5.0 (X11; CrOS x86_64 16000.0.0)",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)",
};
const START: Record<SetupKind, string> = {
  iphone: "Set up this iPhone",
  android: "Set up this phone",
  windows: "Set up this computer",
  chromebook: "Set up this Chromebook",
  mac: "Try to set up this Mac",
};

const device = (over: Partial<DeviceItem> = {}): DeviceItem => ({
  id: "d1",
  name: "Dana's computer",
  device_type: "windows",
  created_at: "2026-01-01T00:00:00Z",
  revoked_at: null,
  last_seen_at: null,
  first_job_at: null,
  first_printed_at: null,
  ...over,
});

function fakeApi() {
  const make = async () => ({ created: { deviceId: "d1", name: "Dana's thing", deviceType: "x", hostname: HOST } });
  return { add: vi.fn<SetupApi["add"]>(make), startOver: vi.fn<SetupApi["startOver"]>(make) };
}

function mount(kind: SetupKind, devices: DeviceItem[] = []) {
  Object.defineProperty(navigator, "userAgent", { value: UA[kind], configurable: true });
  const api = fakeApi();
  const view = render(<DevicesView devices={devices} userId="u1" userAgent={UA[kind]} api={api} />);
  return { api, view };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const copyable = () => Array.from(document.querySelectorAll('button[aria-label^="Show the whole"]')).map((b) => b.textContent);
const storage = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, document.cookie]);

afterEach(cleanup);

describe("Print from your phone or computer", () => {
  it("asks for no name", () => {
    mount("windows");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Print from your phone or computer");
  });

  for (const kind of ["iphone", "android", "windows", "chromebook", "mac"] as SetupKind[]) {
    it(`${kind}: one click to the steps, with only its own code and no connection test`, async () => {
      const { api } = mount(kind);
      click(START[kind]);
      await screen.findByRole("button", { name: "It didn't work" });
      expect(api.add).toHaveBeenCalledTimes(1);
      expect(api.add.mock.calls[0]![1].get("deviceType")).toBe(kind);
      const code = codeFor(kind, HOST);
      if (kind === "iphone") expect(document.querySelector<HTMLInputElement>('input[name="hostname"]')!.value).toBe(HOST);
      else expect(copyable()).toEqual(kind === "chromebook" ? ["Printio", code] : [code]);
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByText("Test my connection")).toBeNull();
      expect(storage()).not.toContain("secret234567");
      for (const a of document.querySelectorAll("a")) expect(a.getAttribute("href")).not.toContain("secret234567");
      // the drawings are for the eyes only, and only ever show the start of the code
      for (const p of document.querySelectorAll("[data-picture]")) {
        expect(p.getAttribute("aria-hidden")).toBe("true");
        expect(p.textContent).not.toContain(HOST);
      }
    });
  }

  it("says the Chromebook protocol must be changed to IPPS", async () => {
    mount("chromebook");
    click(START.chromebook);
    expect((await screen.findByRole("note")).textContent).toContain("Protocol must say IPPS.");
    expect(screen.getByRole("note").textContent).toContain("It starts on IPP.");
    expect(screen.getByRole("note").textContent).toContain("Change it to IPPS, or it will not print.");
    expect(document.body.textContent).toContain("leave it as ipp/print");
  });

  it("warns Windows people off the found printers", async () => {
    mount("windows");
    click(START.windows);
    await screen.findByRole("button", { name: "I did it" });
    expect(document.body.textContent).toContain("Do not pick a printer from the list above it.");
    expect(document.querySelector('a[href="ms-settings:printers"]')).toBeTruthy();
    expect(document.body.textContent).toContain("press Enter.");
  });

  it("shows the connection test only under It didn't work, where Start over turns the old one off", async () => {
    const { api } = mount("windows");
    click(START.windows);
    await screen.findByRole("button", { name: "It didn't work" });
    click("It didn't work");
    expect(screen.getByText("Test my connection")).toBeTruthy();
    expect(screen.getByText("Device type was not IPP Device")).toBeTruthy();
    click("Start over");
    await waitFor(() => expect(api.startOver).toHaveBeenCalled());
    expect(api.startOver.mock.calls[0]![1].get("deviceId")).toBe("d1");
    expect(api.add).toHaveBeenCalledTimes(1);
  });

  it("never makes a second code when you go back and press the button again", async () => {
    const { api } = mount("android");
    click(START.android);
    await screen.findByRole("button", { name: "Back" });
    click("Back");
    click(START.android);
    await screen.findByRole("button", { name: "Back" });
    expect(api.add).toHaveBeenCalledTimes(1);
  });

  it("offers Start over in the list for a set-up that never connected, and only then", async () => {
    const { api } = mount("windows", [device(), device({ id: "d2", name: "Dana's phone", device_type: "android", last_seen_at: "2026-01-02T00:00:00Z" })]);
    expect(screen.queryByRole("button", { name: "Start over: Dana's phone" })).toBeNull();
    click("Start over: Dana's computer");
    await waitFor(() => expect(api.startOver).toHaveBeenCalled());
  });

  it("turns into It printed from the device's real status", async () => {
    const { view, api } = mount("windows");
    click(START.windows);
    await screen.findByRole("button", { name: "I did it" });
    click("I did it");
    expect(screen.getByText("Waiting for your first print...")).toBeTruthy();
    view.rerender(<DevicesView devices={[device({ first_job_at: "x", first_printed_at: "x" })]} userId="u1" userAgent={UA.windows} api={api} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("It printed.");
    expect(document.body.textContent).toContain("You're all set.");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Done"]);
    expect(document.body.textContent).not.toContain("Open anything you want to print.");
  });

  it("offers the website first on a Mac, and sends another kind to that device", () => {
    const { api } = mount("mac");
    expect(screen.getByRole("link", { name: "Print from this website" })).toBeTruthy();
    expect(api.add).not.toHaveBeenCalled();
    click("I'm setting up something else");
    click("Windows computer");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Set it up on that computer");
    expect(api.add).not.toHaveBeenCalled();
  });
});
