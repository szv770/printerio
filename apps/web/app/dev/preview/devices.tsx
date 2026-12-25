"use client";

import { useState } from "react";
import { DevicesView, type DeviceItem, type SetupApi } from "@/app/(dashboard)/devices/DevicesView";
import { SetupFeedbackCard } from "@/components/devices/SetupFeedbackCard";

/** DEV-ONLY: the "Print from your phone or computer" page with made-up devices and no server calls.
 *  variant: "empty", "feedback", "got" / "printed" (the new device has sent / printed its first page). */
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const row = (over: Partial<DeviceItem>): DeviceItem => ({
  id: "d",
  name: "Dana's phone",
  device_type: "android",
  created_at: ago(60),
  revoked_at: null,
  last_seen_at: null,
  first_job_at: null,
  first_printed_at: null,
  ...over,
});
const SAMPLE = [
  row({ id: "d1", last_seen_at: ago(20), first_job_at: ago(9000), first_printed_at: ago(9000) }),
  row({ id: "d2", name: "Dana's computer", device_type: "windows" }),
  row({ id: "d3", name: "Dana's Chromebook", device_type: "chromebook", revoked_at: ago(500) }),
];

export function DevicesPreviewClient({ variant }: { variant?: string }) {
  const [devices, setDevices] = useState<DeviceItem[]>(variant === "empty" ? [] : SAMPLE);
  const add: SetupApi["add"] = async (_prev, form) => {
    const kind = String(form.get("deviceType") ?? "windows");
    const id = `new-${kind}`;
    const done = variant === "printed" ? ago(0) : null;
    setDevices((d) => [row({ id, device_type: kind, name: `Dana's new ${kind}`, first_job_at: variant === "got" ? ago(0) : done, first_printed_at: done }), ...d]);
    return { created: { deviceId: id, name: `Dana's new ${kind}`, deviceType: kind, hostname: "u-3kq9x7m2v5p8d4n6h1j0b7c2w9t5r8y4e6a1sz3.example.com" } };
  };
  return (
    <DevicesView
      userId="preview-user"
      devices={devices}
      feedback={variant === "feedback" ? <SetupFeedbackCard devices={[{ id: "d1", name: "Dana's computer", device_type: "windows" }]} /> : null}
      api={{ add, startOver: add }}
    />
  );
}
