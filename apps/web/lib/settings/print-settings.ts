import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeDatabaseError } from "@/lib/action-errors";
import type { Database } from "@/lib/database.types";
import { BIG_JOB_SHEETS_MAX, isValidTimeZone } from "@/lib/jobs/big-job";
import { normalizeStampSettings } from "@/lib/jobs/user-code";
import { MAX_UPLOAD_LIMIT_MB } from "@/lib/pdf/client-precheck";

/**
 * The print settings of one school, each one validated and saved here for both the school admin's Settings page
 * (app/admin/settings/actions.ts) and "Help from Printio" (app/platform/**). The CALLER authorizes. Who may join and
 * whether admins skip the rules are about people, so they are not here.
 */
export interface SettingsActionState {
  error?: string;
  /** Every form on this page saves a value the page can't visibly reflect
   *  back (a checkbox that was already checked, a textarea that already had
   *  the text in it), so without an explicit confirmation an admin clicking
   *  Save gets no signal at all and can't tell success from a dead button. */
  success?: string;
}

/** Updates organization_settings.default_booklet_binding_side - the binding
 *  side ("left edge binding" / "right edge binding", matching the Kyocera KX
 *  driver's own booklet Layout-tab terminology - docs/architecture.md sec 8)
 *  a NEW booklet-capable printer_profiles row is prefilled with
 *  (app/admin/printers). Never touches any existing profile or in-flight
 *  job - see supabase/migrations/0017_*.sql's column comment. */
export async function saveBookletSide(db: SupabaseClient<Database>, organizationId: string, formData: FormData): Promise<SettingsActionState> {
  const bindingSide = formData.get("defaultBookletBindingSide") === "right" ? "right" : "left";

  const { error } = await db
    .from("organization_settings")
    .update({ default_booklet_binding_side: bindingSide })
    .eq("organization_id", organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save the default booklet binding side.") };

  return {
    success: `Saved. New booklet-capable printer profiles will default to ${
      bindingSide === "right" ? "right edge binding (RTL)" : "left edge binding (LTR)"
    }.`,
  };
}

/** Updates the organization-level print stamp: whether every job gets its sender's user code stamped on the back of every sheet,
 *  what it shows, and how dark it is (organization_settings.stamp_*, supabase/migrations/0033_print_stamp.sql).
 *  Applies to jobs created from now on; a job already created keeps the file it was created with. A checked
 *  checkbox submits "on"; an unchecked one submits nothing, so its absence means off. */
export async function saveStamp(db: SupabaseClient<Database>, organizationId: string, formData: FormData): Promise<SettingsActionState> {
  const parsed = normalizeStampSettings({
    stamp_enabled: formData.get("stampEnabled") === "on",
    stamp_show: String(formData.get("stampShow") ?? ""),
    stamp_strength: String(formData.get("stampStrength") ?? ""),
  });

  const { error } = await db
    .from("organization_settings")
    .update({ stamp_enabled: parsed.enabled, stamp_show: parsed.show, stamp_strength: parsed.strength })
    .eq("organization_id", organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save the print stamp settings.") };

  return {
    success: parsed.enabled
      ? "Saved. New print jobs will carry the user code on page 1."
      : "Saved. New print jobs will not be stamped.",
  };
}

/** Updates organization_settings.auto_retry_failed_prints (supabase/migrations/0035_retry_failed_prints.sql): when
 *  on, a failed print is re-queued automatically until the job's max_attempts is reached, then stays failed with its
 *  message. Off by default - then the teacher presses "Try again". A checked checkbox submits "on"; an unchecked one
 *  submits nothing. If the migration has not been applied the column does not exist and the save fails with a plain
 *  message instead of silently doing nothing. */
export async function saveAutoRetry(db: SupabaseClient<Database>, organizationId: string, formData: FormData): Promise<SettingsActionState> {
  const enabled = formData.get("autoRetryFailedPrints") === "on";

  const { error } = await db
    .from("organization_settings")
    .update({ auto_retry_failed_prints: enabled })
    .eq("organization_id", organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save this setting.") };

  return {
    success: enabled
      ? "Saved. A print that fails will now be retried automatically until its tries run out."
      : "Saved. A failed print now waits for its sender to press Try again.",
  };
}

/** Updates the big-job question limits (migration 0061, lib/jobs/big-job.ts): a job over this many sheets asks
 *  "Print anyway?" on the website (print-dialog jobs are held). Whole numbers 1 to BIG_JOB_SHEETS_MAX. Org admins only. */
export async function saveBigJobLimits(db: SupabaseClient<Database>, organizationId: string, formData: FormData): Promise<SettingsActionState> {
  const read = (name: string): number | null => {
    const raw = String(formData.get(name) ?? "").trim().replace(/,/g, "");
    if (!/^[0-9]+$/.test(raw)) return null;
    const n = Number(raw);
    return n >= 1 && n <= BIG_JOB_SHEETS_MAX ? n : null;
  };
  const bw = read("bigJobBwSheets");
  const color = read("bigJobColorSheets");
  if (bw === null || color === null) return { error: `Enter whole numbers of sheets from 1 to ${BIG_JOB_SHEETS_MAX.toLocaleString("en-US")}.` };

  const { error } = await db
    .from("organization_settings")
    .update({ big_job_bw_sheets: bw, big_job_color_sheets: color })
    .eq("organization_id", organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save the big-job limits.") };

  return { success: "Saved. Bigger jobs than these now ask \"Print anyway?\" first." };
}

/** Updates organization_settings.max_upload_size_bytes: the largest file a member may upload (default 100 MB, migration
 *  0064). Whole MB from 1 to MAX_UPLOAD_LIMIT_MB, so one school cannot fill the print server's disk. Org admins only. */
export async function saveUploadLimit(db: SupabaseClient<Database>, organizationId: string, formData: FormData): Promise<SettingsActionState> {
  const raw = String(formData.get("maxUploadMb") ?? "").trim();
  const mb = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (!(mb >= 1 && mb <= MAX_UPLOAD_LIMIT_MB)) return { error: `Enter a whole number of MB from 1 to ${MAX_UPLOAD_LIMIT_MB}.` };

  const { error } = await db
    .from("organization_settings")
    .update({ max_upload_size_bytes: mb * 1024 * 1024 })
    .eq("organization_id", organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save the file size limit.") };

  return { success: `Saved. Files up to ${mb} MB can now be uploaded.` };
}

/** Updates organization_settings.timezone (migration 0062): the organization's "end of the day" (held big print-dialog
 *  jobs expire at the next local midnight). Must be a time zone the server knows. Org admins only. */
export async function saveTimezone(db: SupabaseClient<Database>, organizationId: string, formData: FormData): Promise<SettingsActionState> {
  const tz = String(formData.get("timezone") ?? "").trim();
  if (!isValidTimeZone(tz)) return { error: "Choose a time zone from the list." };

  const { error } = await db.from("organization_settings").update({ timezone: tz }).eq("organization_id", organizationId);
  if (error) return { error: describeDatabaseError(error, "Couldn't save the time zone.") };

  return { success: `Saved. Your organization's day now ends at midnight ${tz.replace(/_/g, " ")} time.` };
}
