"use server";

import { renameAgent, setAgentPaused, setAgentPollInterval } from "@/lib/agents/admin-ops";
import { agentSupportsCheckOnly } from "@/lib/update-progress";
import { checkSupport, REFUSED } from "@/lib/platform/support-access";
import { nameInSchool, runSupport, type SupportActionState } from "@/lib/platform/support-run";
import {
  createPrinter,
  createPrinterProfile,
  deletePrinterProfile,
  saveTrayLabels,
  sendTestPrint,
  updatePrinter,
  updatePrinterProfile,
} from "@/lib/printers/admin-ops";
import { issueRemoteCommand } from "@/lib/remote-commands";
import {
  saveAutoRetry,
  saveBigJobLimits,
  saveBookletSide,
  saveStamp,
  saveTimezone,
  saveUploadLimit,
} from "@/lib/settings/print-settings";

/**
 * What "Fix printing" allows. Every action here: checkSupport(school, "fix") before anything, the ids in the form must
 * belong to that school, a line in the school's record, then the SAME code the school admin's own pages run.
 * `schoolId` is bound by the page but is still treated as input: the grant is checked for exactly that id.
 * Deliberately absent: anything that makes or shows a key or enrolment code, turns a print server off or removes it,
 * and anything about people or who may join.
 */

const NOT_HERE: SupportActionState = { error: "That is not part of this school." };
const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

export async function addPrinterAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const name = field(formData, "name").trim();
  return runSupport(gate.access, "change", `Added the printer "${name}"`, (ctx) => createPrinter(ctx, formData), "Printer added.");
}

export async function editPrinterAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const name = await nameInSchool(gate.access.organizationId, "printer", field(formData, "printerId"));
  if (name === null) return NOT_HERE;
  return runSupport(gate.access, "change", `Changed the details of the printer "${name}"`, (ctx) => updatePrinter(ctx, formData));
}

export async function trayNamesAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const name = await nameInSchool(gate.access.organizationId, "printer", field(formData, "printerId"));
  if (name === null) return NOT_HERE;
  return runSupport(gate.access, "change", `Named the paper trays of "${name}"`, (ctx) => saveTrayLabels(ctx, formData));
}

export async function addQueueAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const printer = await nameInSchool(gate.access.organizationId, "printer", field(formData, "printerId"));
  if (printer === null) return NOT_HERE;
  const label = field(formData, "label").trim();
  return runSupport(gate.access, "change", `Added the print option "${label}" to "${printer}"`, (ctx) => createPrinterProfile(ctx, formData), "Print option added.");
}

export async function editQueueAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const label = await nameInSchool(gate.access.organizationId, "queue", field(formData, "printerProfileId"));
  if (label === null) return NOT_HERE;
  return runSupport(gate.access, "change", `Changed the print option "${label}"`, (ctx) => updatePrinterProfile(ctx, formData));
}

export async function deleteQueueAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const label = await nameInSchool(gate.access.organizationId, "queue", field(formData, "printerProfileId"));
  if (label === null) return NOT_HERE;
  if (field(formData, "confirm") !== "yes") return { error: "Confirm first." };
  return runSupport(gate.access, "change", `Removed the print option "${label}"`, (ctx) => deletePrinterProfile(ctx, formData), "Removed.");
}

export async function testPageAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const label = await nameInSchool(gate.access.organizationId, "queue", field(formData, "printerProfileId"));
  if (label === null) return NOT_HERE;
  return runSupport(
    gate.access,
    "help",
    `Printed a test page on "${label}"`,
    async (ctx) => {
      const sent = await sendTestPrint(ctx, formData, { sentBy: "Printio team", filePrefix: "Printio team test print" });
      return sent.error !== undefined ? { error: sent.error } : {};
    },
    "Test page sent to the printer. It shows in the school's job list.",
  );
}

export async function renameServerAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const name = await nameInSchool(gate.access.organizationId, "server", field(formData, "agentId"));
  if (name === null) return NOT_HERE;
  return runSupport(gate.access, "change", `Renamed the print server "${name}"`, (ctx) => renameAgent(ctx, formData), "Saved.");
}

export async function pauseServerAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const name = await nameInSchool(gate.access.organizationId, "server", field(formData, "agentId"));
  if (name === null) return NOT_HERE;
  const pause = field(formData, "paused") === "yes";
  if (pause && field(formData, "confirm") !== "yes") return { error: "Confirm first." };
  return runSupport(
    gate.access,
    "change",
    `${pause ? "Paused" : "Resumed"} the print server "${name}"`,
    (ctx) => setAgentPaused(ctx, formData, pause),
    pause ? "Paused. It takes no new jobs until resumed." : "Resumed.",
  );
}

export async function serverSpeedAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const name = await nameInSchool(gate.access.organizationId, "server", field(formData, "agentId"));
  if (name === null) return NOT_HERE;
  return runSupport(gate.access, "change", `Changed how often "${name}" asks for work`, (ctx) => setAgentPollInterval(ctx, formData), "Saved.");
}

/** The fixed help buttons that act on one print server. No free commands: the form only picks a key of this list. */
const HELP = {
  refresh: { command: "REFRESH_PRINTER_STATUS", did: "Refreshed printer status on", interrupts: false },
  program: { command: "RESTART_AGENT_SERVICE", did: "Restarted the print server program on", interrupts: true },
  cleanup: { command: "CLEAR_AGENT_TEMP_FILES", did: "Cleared temporary files on", interrupts: true },
  logs: { command: "GET_LOGS", did: "Fetched the logs of", interrupts: false },
  update: { command: "CHECK_FOR_UPDATE", did: "Checked for updates on", interrupts: false },
} as const;

export async function helpButtonAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const key = field(formData, "button");
  if (!Object.hasOwn(HELP, key)) return { error: "Unknown button." };
  const button = HELP[key as keyof typeof HELP];
  const agentId = field(formData, "agentId");
  const name = await nameInSchool(gate.access.organizationId, "server", agentId);
  if (name === null) return NOT_HERE;
  if (button.interrupts && field(formData, "confirm") !== "yes") return { error: "Confirm first." };

  return runSupport(
    gate.access,
    "help",
    `${button.did} "${name}"`,
    async (ctx) => {
      // "Check for updates" only looks. A print server too old for that would install instead, so it is refused.
      if (button.command === "CHECK_FOR_UPDATE") {
        const { data } = await ctx.db.from("agents").select("version").eq("id", agentId).eq("organization_id", ctx.organizationId).maybeSingle();
        if (!agentSupportsCheckOnly(data?.version)) {
          return { error: "This print server is too old to only check. The school's admin can update it from its page." };
        }
      }
      const sent = await issueRemoteCommand(ctx.db, {
        organizationId: ctx.organizationId,
        issuedBy: ctx.actorId,
        agentId,
        command: button.command,
        payload: button.command === "CHECK_FOR_UPDATE" ? { mode: "check_only" } : undefined,
        audit: false,
      });
      return sent.ok ? {} : { error: sent.error };
    },
    "Sent. The result appears below in about 15 seconds: press Check again.",
  );
}

export async function restartQueueAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const printerProfileId = field(formData, "printerProfileId");
  const label = await nameInSchool(gate.access.organizationId, "queue", printerProfileId);
  if (label === null) return NOT_HERE;
  if (field(formData, "confirm") !== "yes") return { error: "Confirm first." };
  return runSupport(
    gate.access,
    "help",
    `Restarted the print queue of "${label}"`,
    async (ctx) => {
      // The print server and printer come from the queue's own row, never from the form.
      const { data } = await ctx.db.from("printer_profiles").select("agent_id, printer_id").eq("id", printerProfileId).maybeSingle();
      if (!data) return { error: "That print option no longer exists." };
      const sent = await issueRemoteCommand(ctx.db, {
        organizationId: ctx.organizationId,
        issuedBy: ctx.actorId,
        agentId: data.agent_id,
        printerId: data.printer_id,
        command: "RESTART_PRINT_QUEUE",
        payload: { printerProfileId },
        audit: false,
      });
      return sent.ok ? {} : { error: sent.error };
    },
    "Sent. The result appears below in about 15 seconds: press Check again.",
  );
}

/** The print settings (not who may join, and not rules about people). */
const SETTINGS = {
  booklet: { save: saveBookletSide, did: "Changed the default booklet binding side" },
  stamp: { save: saveStamp, did: "Changed the print stamp" },
  retry: { save: saveAutoRetry, did: "Changed retrying of failed prints" },
  bigJobs: { save: saveBigJobLimits, did: "Changed the big-job limits" },
  uploadLimit: { save: saveUploadLimit, did: "Changed the largest file size" },
  timezone: { save: saveTimezone, did: "Changed the time zone" },
} as const;

export async function saveSettingAction(schoolId: string, _prev: SupportActionState, formData: FormData): Promise<SupportActionState> {
  const gate = await checkSupport(schoolId, "fix");
  if (!gate.ok) return { error: REFUSED[gate.reason] };
  const key = field(formData, "setting");
  if (!Object.hasOwn(SETTINGS, key)) return { error: "Unknown setting." };
  const setting = SETTINGS[key as keyof typeof SETTINGS];
  return runSupport(gate.access, "change", setting.did, (ctx) => setting.save(ctx.db, ctx.organizationId, formData), "Saved.");
}
