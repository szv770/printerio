/**
 * Shared DB-aligned types. Kept in sync by hand with supabase/migrations - for
 * the full generated types (all columns), see apps/web/lib/database.types.ts
 * (generated via `supabase gen types typescript`). These are the subset both
 * apps/web and apps/agent need a stable shared shape for.
 */

import type { JobState } from "./job-state";
import type { OrgRole, PolicyAction } from "./policy-engine";

export type { OrgRole, PolicyAction, JobState };

export type QuotaBasis = "pdf_pages" | "printed_sides" | "physical_sheets" | "color_weighted";

export type ColorMode = "bw" | "color";

/** Mirrors apps/agent/src/config.ts's `PrintFitMode` (kept in sync by hand -
 * this package cannot import from apps/agent, see file header). */
export type PrintFitMode = "fit" | "shrink" | "noscale";

export interface FinishingOptions {
  staple: boolean;
  booklet: boolean;
  punch: boolean;
}

export interface DeclaredCapabilities {
  duplex: boolean;
  color: boolean;
  staple: boolean;
  booklet: boolean;
  punch: boolean;
}

/**
 * The logical print request an approved job resolves to. The Agent receives
 * exactly this shape (never a raw Windows queue name from an untrusted
 * client) - see docs/architecture.md sec 9-10.
 */
export interface ResolvedPrintRequest {
  jobId: string;
  printerProfileId: string;
  /** Resolved server/agent-side only; never sent to the browser. */
  windowsQueueName: string;
  pageCount: number;
  copies: number;
  colorMode: ColorMode;
  duplex: boolean;
  paperSize: string;
  finishing: FinishingOptions;
  /** Sheets the printer should report finished for this job (copies x sheets; a booklet counts imposed sheets). Optional: older servers omit it, older Agents ignore it. Used only by printer feedback. */
  expectedPages?: number;
  /**
   * Optional per-job override of the Agent's own configured
   * `PRINTIO_PRINT_FIT_MODE` default. Absent for the vast majority of jobs,
   * whose fit mode is entirely an Agent-machine-level setting (see
   * apps/agent/src/config.ts) - the cloud has no opinion. Set ONLY for a
   * booklet job, forced to `"noscale"`: Printio has already imposed and
   * independently scaled every page to its exact target sheet size
   * (apps/web/lib/pdf/imposition.ts), so asking the driver to `fit`/`shrink`
   * further would silently re-scale an already-correctly-sized page and
   * undo that work. See docs/architecture.md sec 8-10.
   */
  fitMode?: PrintFitMode;
  /**
   * Present only when the profile's output_mode is 'raw': the Agent sends the
   * job straight to host:port (PJL header + PDF) instead of a Windows queue,
   * and `windowsQueueName` is then an empty string. See packages/shared/src/pjl.ts.
   */
  raw?: RawTarget;
}

export interface RawTarget {
  host: string;
  port: number;
  staplePosition: "top-left" | "top-right";
  /** Only meaningful for booklet jobs. */
  bindingSide: "left" | "right";
  /** Double-sided jobs only: "short" flips on the short edge; absent = the usual long edge. */
  duplexEdge?: "long" | "short";
  /** "ledger" for an 11x17 job (PAPER=LEDGER); absent = the printer's default paper. */
  paper?: "ledger";
  /** "cardstock" = MEDIATYPE for the bypass tray (UNPROVEN, see MEDIATYPE_CARDSTOCK_UNPROVEN in pjl.ts); absent = plain, nothing sent. Older Agents ignore it, see CARDSTOCK_MIN_AGENT_VERSION. */
  mediaType?: "cardstock" | "labels" | "transparency";
  /** Input tray (UNPROVEN, INPUT_TRAY_PJL_UNPROVEN in pjl.ts); absent = automatic. Older Agents ignore it, see ADVANCED_OPTIONS_MIN_AGENT_VERSION. */
  inputTray?: "bypass" | "tray1" | "tray2" | "tray3" | "tray4";
  /** Output tray (OUTPUT_TRAY_PJL in pjl.ts); absent = automatic. Older Agents ignore it, see ADVANCED_OPTIONS_MIN_AGENT_VERSION. */
  outputTray?: "finisher" | "finisher-sub" | "separator" | "left";
  /** Colour printers only (UNPROVEN, COLOR_PJL_UNPROVEN in pjl.ts); absent = nothing sent. Older Agents ignore it, see ADVANCED_OPTIONS_MIN_AGENT_VERSION. */
  colorOutput?: "color" | "mono";
  /** "dual-left" = two staples on the left edge (request.finishing.staple is then true; staplePosition is ignored). Older Agents ignore it, see FINISHING_MIN_AGENT_VERSION. */
  stapleStyle?: "dual-left";
  /** 3-hole punch on the left edge. Older Agents ignore it, see FINISHING_MIN_AGENT_VERSION. */
  punch?: boolean;
  jobName: string;
}

/** The fixed, allow-listed remote command set - see docs/architecture.md sec 12. */
export const REMOTE_COMMANDS = [
  "REFRESH_PRINTER_STATUS",
  "CANCEL_PRINT_JOB",
  "RESTART_PRINT_QUEUE",
  "RESTART_AGENT_SERVICE",
  "CLEAR_AGENT_TEMP_FILES",
  "CHECK_FOR_UPDATE",
  "GET_LOGS",
] as const;

export type RemoteCommand = (typeof REMOTE_COMMANDS)[number];

export interface RemoteCommandPayload {
  CANCEL_PRINT_JOB: { jobId: string };
  RESTART_PRINT_QUEUE: { printerProfileId: string };
  REFRESH_PRINTER_STATUS: Record<string, never>;
  RESTART_AGENT_SERVICE: Record<string, never>;
  CLEAR_AGENT_TEMP_FILES: Record<string, never>;
  /** The Agent runs one hardcoded update sequence in its own checkout
   *  (apps/agent/src/self-update.ts) and takes no branch, remote, path, or
   *  command string from the cloud. The ONLY thing a payload can do is pick
   *  the literal mode "check_only" (git fetch + compare, nothing pulled or
   *  installed); anything else, including no payload, is the full update. */
  CHECK_FOR_UPDATE: { mode?: "check_only" };
  /** Payload-free: the Agent reads the tail of its OWN fixed log files (never a path from the cloud) and returns them secret-masked. */
  GET_LOGS: Record<string, never>;
}

/**
 * The Agent version this repository currently ships - the compare-target the
 * admin console shows next to whatever version an Agent actually reported
 * (`agents.version`), so "this machine is on 0.1.0, latest is 0.2.0" is
 * answerable instead of just showing a bare version string with nothing to
 * compare it to.
 *
 * It lives here, not in apps/agent/package.json, because apps/web cannot
 * import from apps/agent (two independent deployables - docs/architecture.md
 * sec 1) while both already depend on this package. Bump it in the same
 * commit that bumps apps/agent/package.json's "version":
 * apps/agent/test/version.test.ts fails the build if the two ever drift, so
 * this cannot silently go stale.
 */
export const LATEST_AGENT_VERSION = "0.2.3";

/**
 * First Agent version that understands CHECK_FOR_UPDATE with payload { mode: "check_only" }. Older Agents ignore
 * the payload and would run the FULL update (pull, install, restart), so the website must never send check_only
 * to an Agent that has not reported at least this version.
 */
export const CHECK_ONLY_MIN_AGENT_VERSION = "0.2.0";

/**
 * First Agent version that sends hole punch (raw.punch) and two staples on the left (raw.stapleStyle) to the printer.
 * An older Agent ignores those fields and would print WITHOUT the finishing, so the download-url route refuses to
 * hand such a job to an Agent that has not reported at least this version.
 */
export const FINISHING_MIN_AGENT_VERSION = "0.2.1";

/**
 * First Agent version that sends the paper type (raw.mediaType = cardstock). An older Agent would ignore it and print the
 * job on plain paper from the normal trays, so the download-url route refuses to hand a cardstock job to an older Agent.
 * The Agent's own package.json version must be raised to this when the change ships.
 */
export const CARDSTOCK_MIN_AGENT_VERSION = "0.2.2";

/**
 * First Agent version that sends labels / transparency, an input or output tray, and the colour lines of a colour
 * printer (raw.mediaType labels|transparency, raw.inputTray, raw.outputTray, raw.colorOutput). An older Agent ignores
 * them and would print on the wrong paper / in the wrong colour, so the download-url route refuses such a job to it.
 */
export const ADVANCED_OPTIONS_MIN_AGENT_VERSION = "0.2.3";

/**
 * Compares two dot-separated version strings numerically (not
 * lexicographically - "0.10.0" is newer than "0.9.0", which a string compare
 * gets backwards). Missing/unparseable segments count as 0, and a null/empty
 * reported version yields "unknown" rather than a guess.
 *
 * Pure and dependency-free specifically so both the web app and the Agent's
 * tests can use the same implementation.
 */
export function compareAgentVersions(
  reported: string | null | undefined,
  latest: string,
): "unknown" | "up_to_date" | "outdated" | "ahead" {
  if (!reported || !reported.trim()) return "unknown";
  const parse = (v: string) => v.trim().split(".").map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(reported);
  const b = parse(latest);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x < y) return "outdated";
    if (x > y) return "ahead";
  }
  return "up_to_date";
}

/** print_job_events.metadata shapes worth typing; unlisted event types carry Record<string, unknown>. */
export interface BookletPaddingMetadata {
  type: "booklet_padding";
  pagesAdded: number;
  paddedPages: number;
}
