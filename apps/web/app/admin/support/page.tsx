import { redirect } from "next/navigation";
import { requireOrgRole } from "@/lib/auth/session";
import { Card, PageHeader } from "@/components/ui";
import { routes } from "@/lib/routes";
import { foldHistory } from "@/lib/support/history";
import { isMissingSupport, isSupportLevel } from "@/lib/support/levels";
import { loadOpenRequest } from "@/lib/support/open-request";
import { createClient } from "@/lib/supabase/server";
import { SupportView } from "./SupportView";

const HISTORY_LIMIT = 200;

/** "Help from Printio". School admins only; everything is read with their own session under row security. */
export default async function SupportPage() {
  const session = await requireOrgRole(["org_admin", "approver"]);
  if (session.membership.role !== "org_admin") redirect(routes.admin);
  const supabase = await createClient();
  const org = session.membership.organization_id;
  const now = new Date();

  const [grants, settings, asked, events] = await Promise.all([
    // "Live" is the database's rule: not stopped, and not yet past the 24 hours.
    supabase
      .from("support_grants")
      .select("level, expires_at")
      .eq("organization_id", org)
      .is("stopped_at", null)
      .gt("expires_at", now.toISOString())
      .order("granted_at", { ascending: false })
      .limit(1),
    // No row: on.
    supabase.from("support_settings").select("look_enabled").eq("organization_id", org).maybeSingle(),
    loadOpenRequest(supabase, org),
    supabase.from("support_events").select("id, actor_name, what, created_at").eq("organization_id", org).order("created_at", { ascending: false }).limit(HISTORY_LIMIT),
  ]);

  const error = grants.error ?? settings.error ?? asked.error ?? events.error;
  if (error) {
    return (
      <div>
        <PageHeader title="Help from Printio" />
        <Card>
          <p className="font-medium">{isMissingSupport(error) ? "Printio needs an update before this works" : "This page could not be loaded"}</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {isMissingSupport(error)
              ? "The database is missing migration 0067_support_access.sql. Until then the Printio team cannot get in."
              : "Try again in a minute."}
          </p>
        </Card>
      </div>
    );
  }

  const g = grants.data?.[0];
  return (
    <SupportView
      now={now}
      lookOn={settings.data?.look_enabled !== false}
      grant={g && isSupportLevel(g.level) ? { level: g.level, expiresAt: g.expires_at } : null}
      request={asked.request}
      history={foldHistory((events.data ?? []).map((e) => ({ id: e.id, who: e.actor_name, what: e.what, at: e.created_at })))}
    />
  );
}
