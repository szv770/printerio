/** Pure presentation helpers for the "Phone & computer" page (no server-only imports, safe in client components). */

export type DeviceTypeKey = "windows" | "android" | "chromebook" | "iphone" | "mac" | "other";

const TYPE_LABELS: Record<DeviceTypeKey, string> = {
  windows: "Windows 11",
  android: "Android",
  chromebook: "Chromebook",
  iphone: "iPhone / iPad",
  mac: "Mac",
  other: "Other",
};

export function deviceTypeLabel(type: string): string {
  return TYPE_LABELS[type as DeviceTypeKey] ?? "Other";
}

export interface DeviceAddress {
  /** Bare hostname, no scheme or path (what Android needs). */
  hostname: string;
  /** Full printer URL (what Windows needs). */
  url: string;
}

export function deviceAddress(hostname: string): DeviceAddress {
  return { hostname, url: `https://${hostname}/ipp/print` };
}

export type DeviceStatusKey = "revoked" | "created" | "connected" | "job_received" | "printed";

export function deviceStatus(d: {
  revoked_at: string | null;
  last_seen_at: string | null;
  first_job_at: string | null;
  first_printed_at: string | null;
}): { key: DeviceStatusKey; label: string; tone: "neutral" | "success" | "warning" } {
  if (d.revoked_at) return { key: "revoked", label: "Turned off", tone: "neutral" };
  if (d.first_printed_at) return { key: "printed", label: "Printed", tone: "success" };
  if (d.first_job_at) return { key: "job_received", label: "First print received", tone: "warning" };
  if (d.last_seen_at) return { key: "connected", label: "Connected, not printed yet", tone: "warning" };
  return { key: "created", label: "Set up, not connected yet", tone: "neutral" };
}

/** Best guess of the device type from a browser user agent (the person can change it). */
export function detectDeviceType(userAgent: string | undefined | null, maxTouchPoints = 0): DeviceTypeKey {
  const ua = userAgent ?? "";
  if (/CrOS/i.test(ua)) return "chromebook";
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iphone";
  // iPadOS 13+ reports itself as a Mac; a Mac with a touch screen is an iPad.
  if (/Macintosh|Mac OS X/i.test(ua)) return maxTouchPoints > 1 ? "iphone" : "mac";
  if (/Windows/i.test(ua)) return "windows";
  return "other";
}
