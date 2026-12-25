import "server-only";
import { narrowSuppliesSnapshot } from "@printio/shared";
import { isAgentOnline } from "@/lib/agent-detail";
import { parseCommandResult } from "@/lib/command-result";
import { failureKind, FAILURE_KINDS } from "@/lib/job-failure";
import { bigJobLimit, orgTimeZone } from "@/lib/jobs/big-job";
import { normalizeStampSettings, type StampSettings } from "@/lib/jobs/user-code";
import { jobStatusDisplay } from "@/lib/job-status-labels";
import { logger } from "@/lib/logger";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/lib/pdf/client-precheck";
import { readTrayLabels } from "@/lib/printers/home-status";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { covers } from "@/lib/support/levels";
import { safeVersion } from "./health";
import type { SupportAccess } from "./support-access";

/**
 * What a support grant opens. The school always comes from the SupportAccess that checkSupport() returned, and every
 * object is built field by field (lib/platform/status.ts explains why). Print servers' keys and enrolment codes are
 * never even selected.
 */
export interface SupportServer {
  id: string;
  name: string;
  online: boolean;
  disabled: boolean;
  paused: boolean;
  version: string | null;
  lastSeenAt: string | null;
  pollSeconds: number | null;
  queues: string[];
}
export interface SupportPrinter {
  id: string;
  name: string;
  vendor: string | null;
  model: string | null;
  location: string | null;
  trays: { key: string; printerName: string; label: string }[];
}
export interface SupportQueue {
  id: string;
  printerId: string;
  agentId: string;
  key: string;
  label: string;
  description: string;
  iconKey: string;
  isDefault: boolean;
  capabilities: { duplex: boolean; color: boolean; staple: boolean; booklet: boolean; punch: boolean };
  paperSizes: string;
  outputMode: "queue" | "raw";
  windowsQueueName: string;
  rawHost: string;
  rawPort: number | null;
  rawStaplePosition: string;
  bookletBindingSide: "left" | "right";
}
export interface SupportSettings {
  bookletSide: "left" | "right";
  autoRetry: boolean;
  bigJobBw: number;
  bigJobColor: number;
  maxUploadMb: number;
  timezone: string;
  stamp: StampSettings;
}
export interface SupportCommand {
  id: string;
  what: string;
  server: string;
  at: string;
  outcome: string;
}
export interface SupportLog {
  server: string;
  at: string;
  files: { name: string; lines: string[] }[];
}
export interface SupportTech {
  servers: SupportServer[];
  printers: SupportPrinter[];
  queues: SupportQueue[];
  settings: SupportSettings | null;
  commands: SupportCommand[];
  logs: SupportLog[];
}

const COMMAND_NAMES: Record<string, string> = {
  REFRESH_PRINTER_STATUS: "Refresh printer status",
  CANCEL_PRINT_JOB: "Cancel a print job",
  RESTART_PRINT_QUEUE: "Restart the print queue",
  RESTART_AGENT_SERVICE: "Restart the print server program",
  CLEAR_AGENT_TEMP_FILES: "Clear temporary files",
  CHECK_FOR_UPDATE: "Check for updates",
  GET_LOGS: "Get logs",
};

/** A sentence made from the answer's numbers and fixed codes, never from text the print computer wrote. */
export function commandOutcome(command: string, status: string, result: unknown): string {
  if (status === "pending") return "Waiting for the print server";
  if (status === "acknowledged") return "Running";
  if (status === "failed") return "Did not work. Get the logs to see why.";
  if (status !== "completed") return "Not known";
  const r = (typeof result === "object" && result !== null ? result : {}) as Record<string, unknown>;
  const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
  if (command === "GET_LOGS") return "Logs received, shown below";
  if (command === "CLEAR_AGENT_TEMP_FILES") {
    const n = count(r.filesRemoved);
    return n === null ? "Done" : `Done. ${n} temporary ${n === 1 ? "file" : "files"} removed.`;
  }
  if (command === "REFRESH_PRINTER_STATUS" || command === "RESTART_PRINT_QUEUE") {
    const n = count(r.queueCount);
    return n === null ? "Done" : `Done. The computer sees ${n} print ${n === 1 ? "queue" : "queues"}.`;
  }
  if (command === "CHECK_FOR_UPDATE") {
    if (r.updated === true) return "Updated. It restarts by itself.";
    if (r.reason === "update_available") return "A newer version is available.";
    if (r.reason === "up_to_date") return "It is up to date.";
    return "It could not check or update by itself.";
  }
  return "Done";
}

/** The print server's own log files; secrets are already masked there. Email addresses and Windows user names are too. */
export function maskPersonal(line: string): string {
  return line
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>")
    .replace(/([\\/]Users[\\/]+)[^\\/"']+/g, "$1<name>");
}

/** Words in a display name that are not a person ("MLM Office", "Room 4 Teacher"): blanking them would hide the printer. */
const NOT_A_NAME = new Set(["admin", "office", "school", "front", "back", "print", "printer", "copier", "server", "room", "library", "staff", "teacher", "student", "computer", "main"]);

/** The words that would identify a member: their names and the part of their email before the @. */
export function personalWords(people: { display_name: string | null; email: string }[]): string[] {
  const words = people.flatMap((p) => [p.display_name ?? "", p.email.split("@")[0] ?? ""]).flatMap((v) => v.split(/[^\p{L}\p{N}]+/u));
  return [...new Set(words.map((w) => w.toLowerCase()).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !NOT_A_NAME.has(w)))];
}

/**
 * For "Look only": a name the school typed (or Windows made up) with anything about a person blanked out: email
 * addresses, another computer's name in a shared queue (\\NAME\queue), a user folder, and members' names.
 */
export function withoutPeople(text: string, words: string[]): string {
  const clean = maskPersonal(text).replace(/^\\\\[^\\]+\\/, "\\\\<computer>\\");
  return clean.replace(/[\p{L}\p{N}]+/gu, (word) => (words.includes(word.toLowerCase()) ? "***" : word));
}

/**
 * Below Full help, a log is cut down to when, how serious and the program's own fixed message. Every other field and
 * every other kind of line can carry a document name, a person or a path, so it is left out.
 */
export function logDigest(lines: string[]): string[] {
  const kept: string[] = [];
  for (const line of lines) {
    try {
      const e = JSON.parse(line) as { ts?: unknown; level?: unknown; msg?: unknown };
      if (typeof e.ts !== "string" || !/^[0-9TZ:.+-]{10,35}$/.test(e.ts)) continue;
      if (typeof e.level !== "string" || !/^(debug|info|warn|error)$/.test(e.level)) continue;
      if (typeof e.msg !== "string" || /[\\/]|\.(pdf|docx?|xlsx?|pptx?|jpe?g|png)\b/i.test(e.msg)) continue;
      kept.push(`${e.ts} ${e.level} ${maskPersonal(e.msg).slice(0, 200)}`);
    } catch {
      // Not one of the program's own lines.
    }
  }
  const left = lines.length - kept.length;
  return left > 0 ? [...kept, `(${left} other ${left === 1 ? "line" : "lines"} left out: they could name a person or a document)`] : kept;
}

export async function loadSupportTech(access: SupportAccess): Promise<SupportTech | null> {
  const db = createServiceRoleClient();
  const org = access.organizationId;
  const [agents, printers, queues, settings, commands, logRows] = await Promise.all([
    db.from("agents").select("id, name, status, paused, version, last_seen_at, poll_interval_seconds, discovered_queues").eq("organization_id", org).order("name").limit(50),
    db.from("printers").select("id, name, vendor, model, location, supplies, tray_labels").eq("organization_id", org).order("name").limit(200),
    db
      .from("printer_profiles")
      .select(
        "id, printer_id, agent_id, key, label, description, icon_key, is_default, declared_capabilities, declared_paper_sizes, windows_queue_name, output_mode, raw_host, raw_port, raw_staple_position, booklet_binding_side, printers!inner(organization_id)",
      )
      .eq("printers.organization_id", org)
      .order("label")
      .limit(500),
    db.from("organization_settings").select("*").eq("organization_id", org).maybeSingle(),
    db.from("remote_commands").select("id, agent_id, command, status, result, created_at").eq("organization_id", org).order("created_at", { ascending: false }).limit(8),
    db.from("remote_commands").select("agent_id, result, created_at").eq("organization_id", org).eq("command", "GET_LOGS").eq("status", "completed").order("created_at", { ascending: false }).limit(5),
  ]);
  const failed = [agents, printers, queues, settings, commands, logRows].find((r) => r.error);
  if (failed) {
    logger.error("support read failed", { code: failed.error?.code });
    return null;
  }

  // Look only: nothing that identifies a person. Members' names are read here only to be blanked out of the rest.
  let words: string[] = [];
  const lookOnly = !covers(access.level, "fix");
  if (lookOnly) {
    const members = await db.from("organization_members").select("user_id").eq("organization_id", org).limit(PEOPLE_LIMIT);
    const ids = (members.data ?? []).map((m) => m.user_id);
    const people = ids.length ? await db.from("profiles").select("display_name, email").in("id", ids) : { data: [], error: null };
    if (members.error || people.error) return null;
    words = personalWords(people.data ?? []);
  }
  const clean = <T extends string | null>(text: T): T => (lookOnly && text ? (withoutPeople(text, words) as T) : text);

  const now = Date.now();
  const servers: SupportServer[] = (agents.data ?? []).map((a) => ({
    id: a.id,
    name: clean(a.name),
    online: a.status !== "disabled" && isAgentOnline(a.last_seen_at, now),
    disabled: a.status === "disabled",
    paused: a.paused === true,
    version: safeVersion(a.version),
    lastSeenAt: a.last_seen_at,
    pollSeconds: a.poll_interval_seconds ?? null,
    queues: (Array.isArray(a.discovered_queues) ? a.discovered_queues : [])
      .map((q) => (q && typeof q === "object" && "windowsQueueName" in q ? String((q as { windowsQueueName?: unknown }).windowsQueueName) : ""))
      .filter(Boolean)
      .map(clean),
  }));
  const serverName = new Map(servers.map((s) => [s.id, s.name]));

  const s = settings.data;
  const seenLogs = new Set<string>();

  return {
    servers,
    printers: (printers.data ?? []).map((p) => {
      const labels = readTrayLabels(p.tray_labels);
      return {
        id: p.id,
        name: clean(p.name),
        vendor: clean(p.vendor),
        model: clean(p.model),
        location: clean(p.location),
        trays: (narrowSuppliesSnapshot(p.supplies)?.trays ?? []).map((t) => ({ key: t.key, printerName: clean(t.printerName), label: clean(labels[t.key] ?? "") })),
      };
    }),
    queues: (queues.data ?? []).map((q) => {
      const c = (q.declared_capabilities ?? {}) as Record<string, unknown>;
      return {
        id: q.id,
        printerId: q.printer_id,
        agentId: q.agent_id,
        key: clean(q.key),
        label: clean(q.label),
        description: clean(q.description ?? ""),
        iconKey: q.icon_key ?? "",
        isDefault: q.is_default === true,
        capabilities: { duplex: c.duplex === true, color: c.color === true, staple: c.staple === true, booklet: c.booklet === true, punch: c.punch === true },
        paperSizes: clean((q.declared_paper_sizes ?? []).join(", ")),
        outputMode: q.output_mode === "raw" ? "raw" : "queue",
        windowsQueueName: clean(q.windows_queue_name ?? ""),
        rawHost: clean(q.raw_host ?? ""),
        rawPort: q.raw_port ?? null,
        rawStaplePosition: q.raw_staple_position ?? "",
        bookletBindingSide: q.booklet_binding_side === "right" ? "right" : "left",
      };
    }),
    settings: s
      ? {
          bookletSide: s.default_booklet_binding_side === "right" ? "right" : "left",
          autoRetry: (s as Record<string, unknown>).auto_retry_failed_prints === true,
          bigJobBw: bigJobLimit(s, "bw"),
          bigJobColor: bigJobLimit(s, "color"),
          maxUploadMb: Math.max(1, Math.round((s.max_upload_size_bytes ?? DEFAULT_MAX_UPLOAD_BYTES) / (1024 * 1024))),
          timezone: orgTimeZone(s),
          stamp: normalizeStampSettings(s),
        }
      : null,
    commands: (commands.data ?? []).map((c) => ({
      id: c.id,
      what: COMMAND_NAMES[c.command] ?? "Command",
      server: serverName.get(c.agent_id) ?? "Print server",
      at: c.created_at,
      outcome: commandOutcome(c.command, c.status, c.result),
    })),
    logs: (logRows.data ?? [])
      .filter((r) => (seenLogs.has(r.agent_id) ? false : !!seenLogs.add(r.agent_id)))
      .map((r) => ({
        server: serverName.get(r.agent_id) ?? "Print server",
        at: r.created_at,
        files: parseCommandResult(r.result).files.map((f) => ({
          name: clean(f.name),
          lines: covers(access.level, "full") ? f.lines.map(maskPersonal) : logDigest(f.lines),
        })),
      })),
  };
}

export interface SupportPerson {
  name: string;
  email: string;
  role: string;
  active: boolean;
}
export interface SupportJob {
  id: string;
  document: string;
  who: string;
  status: string;
  problem: string | null;
  printer: string | null;
  pages: number;
  copies: number;
  at: string;
  hasFile: boolean;
}

export const PEOPLE_LIMIT = 500;
export const JOB_LIMIT = 100;

/** Full help only. */
export async function loadSupportPeople(access: SupportAccess): Promise<{ people: SupportPerson[]; jobs: SupportJob[] } | null> {
  if (!covers(access.level, "full")) return null;
  const db = createServiceRoleClient();
  const org = access.organizationId;
  const [members, jobs, printers] = await Promise.all([
    db.from("organization_members").select("user_id, role, status").eq("organization_id", org).limit(PEOPLE_LIMIT),
    db
      .from("print_jobs")
      .select("id, original_file_name, created_by, status, error_message, printer_id, source_pdf_pages, copies, created_at, original_file_path, files_purged_at")
      .eq("organization_id", org)
      .order("created_at", { ascending: false })
      .limit(JOB_LIMIT),
    db.from("printers").select("id, name").eq("organization_id", org).limit(200),
  ]);
  if (members.error || jobs.error || printers.error) return null;
  const ids = [...new Set([...(members.data ?? []).map((m) => m.user_id), ...(jobs.data ?? []).map((j) => j.created_by)])];
  const profiles = ids.length ? await db.from("profiles").select("id, display_name, email").in("id", ids) : { data: [], error: null };
  if (profiles.error) return null;
  const who = new Map((profiles.data ?? []).map((p) => [p.id, { name: p.display_name?.trim() || p.email, email: p.email }]));
  const memberIds = new Set((members.data ?? []).map((m) => m.user_id));
  const printerName = new Map((printers.data ?? []).map((p) => [p.id, p.name]));

  return {
    people: (members.data ?? [])
      .map((m) => ({
        name: who.get(m.user_id)?.name ?? "Unknown",
        email: who.get(m.user_id)?.email ?? "",
        role: m.role,
        active: m.status === "active",
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    jobs: (jobs.data ?? []).map((j) => ({
      id: j.id,
      document: j.original_file_name,
      // A test page the team sent is not one of the school's people.
      who: memberIds.has(j.created_by) ? (who.get(j.created_by)?.name ?? "Unknown") : "Printio team or a removed person",
      status: jobStatusDisplay(j.status, j.error_message).label,
      problem: j.status === "failed" ? FAILURE_KINDS[failureKind(j.error_message)] : null,
      printer: j.printer_id ? (printerName.get(j.printer_id) ?? null) : null,
      pages: j.source_pdf_pages,
      copies: j.copies,
      at: j.created_at,
      hasFile: !j.files_purged_at && !!j.original_file_path,
    })),
  };
}
