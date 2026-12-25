"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { requireSessionOrRedirect } from "@/lib/auth/session";
import { getGatewayEnv } from "@/lib/env";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { createDevice, deleteDevice, listDevicesForMember, reportIssue, revokeDevice } from "@/lib/devices/devices";
import { submitSetupFeedback } from "@/lib/devices/setup-feedback-server";
import { saveConnectionTest } from "@/lib/devices/connection-test-server";
import type { ConnectionVerdict } from "@/lib/devices/connection-test";
import { automaticName, OTHER_KINDS, thingWord } from "@/lib/devices/setup-guide";
import { routes } from "@/lib/routes";

export interface AddDeviceState {
  error?: string;
  /** Returned once, right after creation. The raw token only exists inside this hostname and is never stored. */
  created?: { deviceId: string; name: string; deviceType: string; hostname: string };
}

export interface RevokeDeviceState {
  error?: string;
  revokedId?: string;
}

type Member = { userId: string; organizationId: string; displayName: string | null };

/** Makes a device and its code. The name is picked here: "Dana's iPhone", then "Dana's iPhone 2". */
async function makeDevice(member: Member, deviceType: string, word: string): Promise<AddDeviceState> {
  const supabase = await createClient();
  const mine = await listDevicesForMember(supabase, member);
  const res = await createDevice(supabase, {
    ...member,
    name: automaticName(member.displayName, word, mine.filter((d) => !d.revoked_at).map((d) => d.name)),
    deviceType,
    baseDomain: getGatewayEnv().baseDomain,
  });
  if (!res.ok) return { error: res.error };
  revalidatePath(routes.devices);
  return { created: { deviceId: res.device.id, name: res.device.name, deviceType: res.device.device_type, hostname: res.hostname } };
}

export async function addDeviceAction(_prev: AddDeviceState, formData: FormData): Promise<AddDeviceState> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "Your account is not part of an organization yet." };
  const kind = OTHER_KINDS.find((o) => o.kind === formData.get("deviceType"))?.kind;
  if (!kind) return { error: "Choose what kind of device this is." };
  const member = { userId: session.userId, organizationId: session.membership.organization_id, displayName: session.profile.display_name };
  return makeDevice(member, kind, thingWord(kind, formData.get("ipad") === "1"));
}

/** "Start over": turns the old code off and makes a new one for the same kind of device. */
export async function startOverAction(_prev: AddDeviceState, formData: FormData): Promise<AddDeviceState> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "Your account is not part of an organization yet." };
  const member = { userId: session.userId, organizationId: session.membership.organization_id, displayName: session.profile.display_name };
  const supabase = await createClient();
  const old = (await listDevicesForMember(supabase, member)).find((d) => d.id === formData.get("deviceId"));
  const kind = OTHER_KINDS.find((o) => o.kind === old?.device_type)?.kind;
  if (!old || !kind) return { error: "Device not found." };
  const off = await revokeDevice(supabase, { deviceId: old.id, organizationId: member.organizationId, userId: member.userId });
  if (!off.ok) return { error: off.error };
  revalidatePath(routes.devices);
  return makeDevice(member, kind, thingWord(kind, old.name.includes("iPad")));
}

export async function revokeDeviceAction(_prev: RevokeDeviceState, formData: FormData): Promise<RevokeDeviceState> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "Your account is not part of an organization yet." };
  const deviceId = String(formData.get("deviceId") ?? "");
  if (!deviceId) return { error: "Device not found." };

  const supabase = await createClient();
  const res = await revokeDevice(supabase, { deviceId, organizationId: session.membership.organization_id, userId: session.userId });
  if (!res.ok) return { error: res.error };
  revalidatePath(routes.devices);
  return { revokedId: deviceId };
}

export interface DeleteDeviceState {
  error?: string;
  deletedId?: string;
}

/**
 * Permanently deletes one of the signed-in member's own devices. The delete runs through the service-role client
 * (browser roles cannot delete), so identity comes from the verified session and the query is scoped to that
 * user AND organization; the device id from the form is never trusted on its own.
 */
export async function deleteDeviceAction(_prev: DeleteDeviceState, formData: FormData): Promise<DeleteDeviceState> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "Your account is not part of an organization yet." };
  const deviceId = String(formData.get("deviceId") ?? "");
  if (!deviceId) return { error: "Device not found." };

  const res = await deleteDevice(createServiceRoleClient(), {
    deviceId,
    organizationId: session.membership.organization_id,
    userId: session.userId,
  });
  if (!res.ok) return { error: res.error };
  revalidatePath(routes.devices);
  return { deletedId: deviceId };
}

export interface ReportIssueState {
  error?: string;
  fieldErrors?: { kind?: string; note?: string };
  reportedId?: string;
}

export async function reportIssueAction(_prev: ReportIssueState, formData: FormData): Promise<ReportIssueState> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "Your account is not part of an organization yet." };
  const deviceId = String(formData.get("deviceId") ?? "");
  if (!deviceId) return { error: "Device not found." };

  const supabase = await createClient();
  const res = await reportIssue(supabase, {
    deviceId,
    userId: session.userId,
    organizationId: session.membership.organization_id,
    kind: String(formData.get("kind") ?? ""),
    note: String(formData.get("note") ?? ""),
  });
  if (!res.ok) return res.field ? { error: res.error, fieldErrors: { [res.field]: res.error } } : { error: res.error };
  revalidatePath(routes.devices);
  return { reportedId: deviceId };
}

export interface SetupFeedbackState {
  error?: string;
  answeredId?: string;
  outcome?: "ok" | "problem";
}

/** "Did it come out OK?" - Yes, or "Something was wrong" with a short note. */
export async function submitSetupFeedbackAction(_prev: SetupFeedbackState, formData: FormData): Promise<SetupFeedbackState> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "Your account is not part of an organization yet." };
  const deviceId = String(formData.get("deviceId") ?? "");
  if (!deviceId) return { error: "Device not found." };
  const supabase = await createClient();
  const res = await submitSetupFeedback(supabase, {
    deviceId,
    userId: session.userId,
    organizationId: session.membership.organization_id,
    outcome: String(formData.get("outcome") ?? ""),
    note: String(formData.get("note") ?? ""),
    variant: String(formData.get("variant") ?? ""),
  });
  if (!res.ok) return { error: res.error };
  revalidatePath(routes.devices);
  revalidatePath(routes.dashboard);
  return { answeredId: deviceId, outcome: formData.get("outcome") === "ok" ? "ok" : "problem" };
}

export interface ConnectionTestState {
  error?: string;
  verdict?: ConnectionVerdict;
}

/** Saves what the browser on the device found out (yes/no + timings for three addresses). The browser's words are
 *  validated and the verdict is worked out here; see lib/devices/connection-test-server.ts. */
export async function saveConnectionTestAction(deviceId: string, report: unknown): Promise<ConnectionTestState> {
  const session = await requireSessionOrRedirect();
  if (!session.membership) return { error: "Your account is not part of an organization yet." };
  const res = await saveConnectionTest(createServiceRoleClient(), {
    deviceId: String(deviceId ?? ""),
    userId: session.userId,
    organizationId: session.membership.organization_id,
    report,
    userAgent: (await headers()).get("user-agent"),
  });
  if (!res.ok) return { error: res.error };
  revalidatePath(routes.devices);
  return { verdict: res.verdict };
}
