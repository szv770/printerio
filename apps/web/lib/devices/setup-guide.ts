/** What "Print from your phone or computer" says for each kind of device (pure, safe in client components).
 *  The words in the steps and in the drawn screens (components/devices/setup/pictures.tsx) follow the real menus;
 *  change them together. **Two stars** mark the thing to tap. */
import { deviceAddress, detectDeviceType } from "./present";

export type SetupKind = "iphone" | "android" | "windows" | "chromebook" | "mac";
/** What this browser is running on. An iPad is set up exactly like an iPhone but is called an iPad. */
export type Detected = SetupKind | "ipad" | "other";

export function detectSetup(userAgent: string | null | undefined, maxTouchPoints = 0): Detected {
  const type = detectDeviceType(userAgent, maxTouchPoints);
  if (type === "iphone" && /iPad|Macintosh/i.test(userAgent ?? "")) return "ipad";
  return type;
}

export const kindOf = (d: Detected): SetupKind | null => (d === "ipad" ? "iphone" : d === "other" ? null : d);

/** "Set up this iPhone", and the word used in the automatic name ("Dana's phone"). */
export function thingWord(kind: SetupKind, ipad = false): string {
  if (kind === "iphone") return ipad ? "iPad" : "iPhone";
  return { android: "phone", windows: "computer", chromebook: "Chromebook", mac: "Mac" }[kind];
}

export const OTHER_KINDS: { kind: SetupKind; label: string }[] = [
  { kind: "android", label: "Android phone" },
  { kind: "iphone", label: "iPhone or iPad" },
  { kind: "windows", label: "Windows computer" },
  { kind: "mac", label: "Mac" },
  { kind: "chromebook", label: "Chromebook" },
];

/** "Dana's iPhone", then "Dana's iPhone 2". `taken` holds the names of the person's working devices. */
export function automaticName(displayName: string | null | undefined, word: string, taken: readonly string[]): string {
  const first = displayName?.trim().split(/\s+/)[0]?.slice(0, 40);
  const base = first ? `${first}'s ${word}` : `My ${word}`;
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return name;
}

/** The one code each kind needs, exactly as it is typed or pasted. */
export function codeFor(kind: SetupKind, hostname: string): string {
  if (kind === "windows") return deviceAddress(hostname).url;
  if (kind === "chromebook") return `${hostname}:443`;
  if (kind === "mac") return `lpadmin -p Printio -E -v ipps://${hostname}/ipp/print -m everywhere`;
  return hostname;
}

/** The start of a code, for the drawn text boxes. */
export const shortCode = (value: string, length = 22) => (value.length > length ? `${value.slice(0, length)}…` : value);

export type PictureId =
  | "win-add-device" | "win-add-manually" | "win-ip-option" | "win-device-type"
  | "cros-search" | "cros-add" | "cros-form"
  | "android-search" | "android-service" | "android-menu" | "android-add"
  | "ios-allow" | "ios-close" | "ios-settings" | "ios-install" | "ios-confirm";

export interface SetupStep {
  title: string;
  note?: string;
  picture?: PictureId;
  /** Something to do right in the step. */
  extra?: "windows-settings" | "windows-code" | "chromebook-fields" | "android-code" | "profile" | "terminal";
}

export interface SetupScreen {
  title: string;
  steps: SetupStep[];
  /** The button that moves on. */
  next: string;
  /** A small "it looks different here" answer. */
  aside?: { label: string; text: string };
}

export function setupScreens(kind: SetupKind): SetupScreen[] {
  if (kind === "windows") {
    return [
      {
        title: "Add Printio to Windows",
        next: "I did it",
        steps: [
          { title: "Open printer settings, then click **Add device** at the top", picture: "win-add-device", extra: "windows-settings" },
          {
            title: "Scroll to the end of the list, then click **Add manually**",
            note: "It may take a few seconds to show. Do not pick a printer from the list above it.",
            picture: "win-add-manually",
          },
          { title: "Choose **Add a printer using an IP address or hostname**, then **Next**", picture: "win-ip-option" },
          { title: "Pick **IPP Device**, paste the link, then **Next**", note: "Windows needs about 30 seconds.", picture: "win-device-type", extra: "windows-code" },
        ],
      },
    ];
  }
  if (kind === "chromebook") {
    return [
      {
        title: "Add Printio to your Chromebook",
        next: "I did it",
        steps: [
          { title: "Open **Settings** and search for **Printers**", note: "Click the clock, then the gear.", picture: "cros-search" },
          { title: "Click **Add printer**", note: "If a list opens, choose Add manually.", picture: "cros-add" },
          { title: "Type a name, paste the address, change **Protocol** to **IPPS**, then click **Add**", picture: "cros-form", extra: "chromebook-fields" },
        ],
      },
    ];
  }
  if (kind === "android") {
    return [
      {
        title: "Add the printer",
        next: "I did it",
        aside: { label: "My phone looks different", text: "Menus differ between phones. In Settings, search for “Printing” and open Default Print Service." },
        steps: [
          { title: "Copy the printer code. Then open **Settings** and search for **Printing**", picture: "android-search", extra: "android-code" },
          { title: "Tap **Default Print Service**", picture: "android-service" },
          { title: "Tap the **3 dots**, then **Add printer**", picture: "android-menu" },
          { title: "Tap **Add printer by IP address**, paste, tap **Add**", picture: "android-add" },
        ],
      },
    ];
  }
  if (kind === "iphone") {
    return [
      {
        title: "Get the printer file",
        next: "Next",
        steps: [
          { title: "Tap **Get the printer file**, then **Allow**", note: "Use Safari.", picture: "ios-allow", extra: "profile" },
          { title: "Tap **Close**", picture: "ios-close" },
        ],
      },
      {
        title: "Now install it",
        next: "I did it",
        aside: {
          label: "I don't see Profile Downloaded",
          text: "Look in Settings, General, VPN & Device Management. The file is removed after 8 minutes, so get it again if it is gone.",
        },
        steps: [
          { title: "Open **Settings** and tap **Profile Downloaded**", note: "It is near the top.", picture: "ios-settings" },
          { title: "Tap **Install**, at the top right", note: "It says “Not Signed”. That is normal.", picture: "ios-install" },
          { title: "Tap **Install** again, then **Done**", picture: "ios-confirm" },
        ],
      },
    ];
  }
  return [
    {
      title: "Add Printio to your Mac",
      next: "I did it",
      steps: [{ title: "Open **Terminal**, paste this line, press **Return**", note: "Press Command + Space and type Terminal. If nothing comes back, it worked.", extra: "terminal" }],
    },
  ];
}

export function printSteps(kind: SetupKind): string[] {
  if (kind === "iphone") return ["Open anything you want to print.", "Tap **Share**, then **Print**.", "Choose your **Printio** printer."];
  if (kind === "android") return ["Open anything you want to print.", "Tap the **3 dots** or **Share**, then **Print**.", "Choose the new printer."];
  const keys = kind === "mac" ? "Command + P" : "Ctrl + P";
  return ["Open anything you want to print.", `Press **${keys}**.`, "Choose your **Printio** printer, then **Print**."];
}

/** The likeliest reasons, most likely first. */
export function likelyCauses(kind: SetupKind): { title: string; fix: string }[] {
  const wifi = { title: "This Wi-Fi may be blocking it", fix: "Try another Wi-Fi, or test the connection below." };
  if (kind === "chromebook")
    return [
      { title: "Protocol still says IPP", fix: "It must say IPPS, with the S. Remove the printer and add it again." },
      { title: "A box has a typo", fix: "Address ends in :443. Leave Queue as ipp/print." },
      { title: "A school Chromebook may not allow new printers", fix: "Ask your school." },
    ];
  if (kind === "windows")
    return [
      { title: "Device type was not IPP Device", fix: "Add it again and pick IPP Device, not Autodetect or TCP/IP." },
      { title: "Part of the link is missing", fix: "Paste the whole link, starting with https://." },
      wifi,
    ];
  if (kind === "android")
    return [
      { title: "Something extra got pasted", fix: "Paste only the code. No https:// and nothing after it." },
      { title: "Default Print Service is off", fix: "Open it in Settings and turn it on." },
      wifi,
    ];
  if (kind === "iphone")
    return [
      { title: "The file was not installed", fix: "Open Settings and look for Profile Downloaded." },
      { title: "The printer is not in the list yet", fix: "Wait 10 seconds and tap Printer again." },
      wifi,
    ];
  return [{ title: "Terminal showed an error", fix: "Copy the whole line and paste it again." }, wifi];
}
