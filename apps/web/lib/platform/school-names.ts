import "server-only";
import { logger } from "@/lib/logger";
import type { createServiceRoleClient } from "@/lib/supabase/service-role";
import { isMissingSupport } from "@/lib/support/levels";
import type { SchoolDetail } from "./status";
import { PEOPLE_LIMIT, personalWords, withoutPeople } from "./support-data";

/**
 * What the always-visible school summary may name. With Look only on (or a live grant) the school's own names for its
 * print servers and printers are shown with members' names blanked out; with neither, they are only numbered and
 * models are left out. Done here, on the server, so a hidden name never reaches the browser. (The All schools page
 * carries no server or printer names at all.) Anything that cannot be read hides the names. A database without
 * migration 0067 has no switch to turn off, so it counts as on.
 */
export async function protectNames(db: ReturnType<typeof createServiceRoleClient>, school: SchoolDetail): Promise<SchoolDetail> {
  const words = await wordsToBlank(db, school.id);
  const clean = (text: string) => withoutPeople(text, words ?? []);
  const servers = school.servers.map((s, i) => ({ ...s, name: words ? clean(s.name) : `Print server ${i + 1}` }));
  const printers = school.printers.map((p, i) => ({
    ...p,
    name: words ? clean(p.name) : `Printer ${i + 1}`,
    model: words && p.model ? clean(p.model) : null,
  }));
  const renamed = new Map(school.printers.map((p, i) => [p.name, printers[i]!.name]));
  return { ...school, servers, printers, problems: school.problems.map((p) => ({ ...p, printer: p.printer === null ? null : (renamed.get(p.printer) ?? null) })) };
}

/** Members' names to blank out, or null when no names may be shown. */
async function wordsToBlank(db: ReturnType<typeof createServiceRoleClient>, organizationId: string): Promise<string[] | null> {
  const has = await db.rpc("support_live_grant", { p_organization_id: organizationId });
  if (has.error ? !isMissingSupport(has.error) : !has.data?.length) {
    if (has.error) logger.error("could not read support access for the school summary", { code: has.error.code });
    return null;
  }
  const members = await db.from("organization_members").select("user_id").eq("organization_id", organizationId).limit(PEOPLE_LIMIT);
  const ids = (members.data ?? []).map((m) => m.user_id);
  const people = ids.length ? await db.from("profiles").select("display_name, email").in("id", ids) : { data: [], error: null };
  if (members.error || people.error) return null;
  return personalWords(people.data ?? []);
}
