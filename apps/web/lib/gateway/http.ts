import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ZodType } from "zod";
import type { Database } from "@/lib/database.types";
import { getGatewayEnv } from "@/lib/env";
import { authenticateAgentRequest } from "@/lib/agent-auth";
import { DEVICE_COLUMNS, type DeviceRow } from "@/lib/devices/devices";
import { friendlyFailureMessage } from "@/lib/job-failure";
import { jobWaiting } from "@/lib/job-waiting";

/** Shared plumbing for the /api/gateway/* route handlers (docs/superpowers/specs/2026-10-22-gateway-contract.md). */

type Client = SupabaseClient<Database>;

/** The contract's error shape: `{ error: "<code>", message: "<plain words>" }`. */
export function gatewayError(status: number, error: string, message: string): Response {
  return Response.json({ error, message }, { status });
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time string comparison that does not leak length (both sides are hashed to 32 bytes first). */
export function secretsMatch(provided: string, expected: string): boolean {
  return timingSafeEqual(sha256(provided), sha256(expected));
}

/**
 * Who is calling a gateway route.
 * - A print server signing in with its own key (`Bearer <agentId>.<deviceSecret>`, the same key its agent uses): it
 *   may only touch devices and jobs of its own school (`organizationId`), and loses access the moment the server is
 *   revoked.
 * - The old shared secret (`Bearer <GATEWAY_SHARED_SECRET>`): one value for every school, so not scoped
 *   (`organizationId: null`). Still accepted for one release as the rollback path; every use is remembered so the
 *   Servers page can say it is still in use.
 */
export interface GatewayCaller {
  organizationId: string | null;
  agentId: string | null;
}

const SERVER_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\./i;

let lastSharedSecretUseAt: number | null = null;
const lastServerKeyUseAt = new Map<string, number>();
/** When this server's gateway last signed in with the server's own key (this process only), or null. */
export function lastServerKeyUse(agentId: string): Date | null {
  const at = lastServerKeyUseAt.get(agentId);
  return at === undefined ? null : new Date(at);
}
/** When a gateway last signed in with the old shared secret (this process only), or null. */
export function lastSharedSecretUse(): Date | null {
  return lastSharedSecretUseAt === null ? null : new Date(lastSharedSecretUseAt);
}

/**
 * Checks the caller. Returns the caller, or the response to send: 401 for a missing/wrong credential, 503 when a
 * shared secret is offered but this deployment has none configured (so a misconfiguration is visible, and nothing
 * can ever authenticate against an unset secret).
 */
export async function authenticateGateway(request: Request): Promise<GatewayCaller | Response> {
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";

  if (SERVER_KEY.test(provided)) {
    let agent;
    try {
      agent = await authenticateAgentRequest(request);
    } catch {
      return gatewayError(500, "internal_error", "Something went wrong on our side. Try again.");
    }
    if (!agent) return gatewayError(401, "unauthorized", "Missing or wrong gateway credentials.");
    lastServerKeyUseAt.set(agent.id, Date.now());
    return { organizationId: agent.organizationId, agentId: agent.id };
  }

  let secret: string | null;
  try {
    secret = getGatewayEnv().sharedSecret;
  } catch {
    secret = null;
  }
  if (!secret) return gatewayError(503, "gateway_not_configured", "The gateway is not set up on this server yet.");
  if (!provided || !secretsMatch(provided, secret)) {
    return gatewayError(401, "unauthorized", "Missing or wrong gateway credentials.");
  }
  lastSharedSecretUseAt = Date.now();
  return { organizationId: null, agentId: null };
}

/** True when a server-key caller is asking about another school's row (answer as if it does not exist). */
export function outsideCallerSchool(caller: GatewayCaller, organizationId: string): boolean {
  return caller.organizationId !== null && caller.organizationId !== organizationId;
}

/** Parses the JSON body with a zod schema. Never throws: a bad body is a 400 response. */
export async function parseBody<T>(request: Request, schema: ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: gatewayError(400, "invalid_json", "The request body must be JSON.") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first && first.path.length > 0 ? ` (${first.path.join(".")})` : "";
    return { ok: false, response: gatewayError(400, "invalid_request", `The request was not understood${where}.`) };
  }
  return { ok: true, data: parsed.data };
}

export interface ActiveMember {
  userId: string;
  organizationId: string;
  role: string;
  department: string | null;
}

export type DeviceLookup =
  | { ok: true; device: DeviceRow; member: ActiveMember }
  | { ok: false; response: Response };

/**
 * Never trust a deviceId from the request: it must exist, not be revoked, and its owner must still be an active
 * member of the device's organization. Returns the member the job runs as.
 */
export async function loadUsableDevice(supabase: Client, deviceId: string, caller: GatewayCaller): Promise<DeviceLookup> {
  const { data: device, error } = await supabase.from("member_devices").select(DEVICE_COLUMNS).eq("id", deviceId).maybeSingle();
  if (error) return { ok: false, response: gatewayError(500, "internal_error", "Could not look up the device.") };
  if (!device) return { ok: false, response: gatewayError(404, "unknown_device", "This device is not registered.") };
  return checkDeviceUsable(supabase, device as unknown as DeviceRow, caller);
}

/** A device of another school is "not registered" to a server-key caller: it must not even learn it exists. */
export async function checkDeviceUsable(supabase: Client, device: DeviceRow, caller: GatewayCaller): Promise<DeviceLookup> {
  if (outsideCallerSchool(caller, device.organization_id)) {
    return { ok: false, response: gatewayError(404, "unknown_device", "This device is not registered.") };
  }
  if (device.revoked_at) {
    return { ok: false, response: gatewayError(403, "revoked", "This device was turned off. Set it up again in Printio under Phone & computer.") };
  }
  const { data: membership, error } = await supabase
    .from("organization_members")
    .select("organization_id, user_id, role, department, status")
    .eq("user_id", device.user_id)
    .eq("organization_id", device.organization_id)
    .maybeSingle();
  if (error) return { ok: false, response: gatewayError(500, "internal_error", "Could not look up the device's user.") };
  if (!membership || membership.status !== "active") {
    return { ok: false, response: gatewayError(403, "inactive_member", "The user this device belongs to can no longer print.") };
  }
  return {
    ok: true,
    device,
    member: {
      userId: membership.user_id,
      organizationId: membership.organization_id,
      role: membership.role,
      department: membership.department,
    },
  };
}

/** What the sender sees next to a job's state, in plain words. */
export function jobMessage(input: {
  status: string;
  heldReason?: string | null;
  policyReasons?: string[] | null;
  errorMessage?: string | null;
}): string | undefined {
  switch (input.status) {
    case "held":
      return input.heldReason || "Waiting for you to choose how to print it on the website.";
    case "pending_approval":
      return "Waiting for approval before it prints.";
    case "denied":
      return input.policyReasons?.[0] || "Your organization's print rules do not allow this job.";
    case "rejected":
      return "An approver declined this job.";
    case "expired":
      return "This job waited too long and was cancelled.";
    case "failed":
      return friendlyFailureMessage(input.errorMessage);
    default:
      // Queued but the printer could not take it yet: say why (plain words). Otherwise a queued job has no message.
      return jobWaiting(input.status, input.errorMessage)?.text;
  }
}

/** "unavailable" | "unknown" while a queued job is waiting for the printer (see lib/job-waiting.ts), else undefined. */
export function jobWaitingKind(input: { status: string; errorMessage?: string | null }): "unavailable" | "unknown" | undefined {
  return jobWaiting(input.status, input.errorMessage)?.kind;
}
