import "server-only";
import { describeDatabaseError } from "@/lib/action-errors";
import { parsePollSeconds } from "@/lib/poll-interval";
import type { OpContext } from "@/lib/printers/admin-ops";

/**
 * The print server settings that "Help from Printio" may change too (rename, pause, speed): one implementation for
 * app/admin/agents/actions.ts and app/platform/**. The CALLER authorizes; every write is scoped to `organizationId`.
 * Nothing that creates or shows a key or enrolment code belongs here.
 */
export interface AgentOpState {
  error?: string;
  success?: string;
}

export async function renameAgent(ctx: OpContext, formData: FormData): Promise<AgentOpState> {
  const agentId = String(formData.get("agentId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "Name is required." };

  const { error } = await ctx.db.from("agents").update({ name }).eq("id", agentId).eq("organization_id", ctx.organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't rename that agent.") };
  return {};
}

/** Why pausing is only this column: see pauseAgentAction (app/admin/agents/actions.ts). */
export async function setAgentPaused(ctx: OpContext, formData: FormData, paused: boolean): Promise<AgentOpState> {
  const agentId = String(formData.get("agentId") ?? "");
  const { data: updated, error } = await ctx.db
    .from("agents")
    .update({
      paused,
      paused_at: paused ? new Date().toISOString() : null,
      paused_by: paused ? ctx.actorId : null,
    })
    .eq("id", agentId)
    .eq("organization_id", ctx.organizationId)
    .select("id")
    .maybeSingle();
  if (error) {
    return { error: describeDatabaseError(error, paused ? "Couldn't pause that agent." : "Couldn't resume that agent.") };
  }
  if (!updated) return { error: "Agent not found." };

  await ctx.audit({ action: paused ? "agent.paused" : "agent.resumed", target_type: "agents", target_id: agentId, metadata: {} });
  return {};
}

export async function setAgentPollInterval(ctx: OpContext, formData: FormData): Promise<AgentOpState> {
  const agentId = String(formData.get("agentId") ?? "");
  const parsed = parsePollSeconds(String(formData.get("seconds") ?? ""));
  if (!parsed.ok) return { error: "Choose a speed from the list." };

  const { error } = await ctx.db
    .from("agents")
    .update({ poll_interval_seconds: parsed.value })
    .eq("id", agentId)
    .eq("organization_id", ctx.organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save that speed.") };
  return {};
}
