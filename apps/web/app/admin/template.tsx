import { requireOrgRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadOpenRequest } from "@/lib/support/open-request";
import { SupportRequestDialog } from "./support/SupportRequestDialog";

/**
 * On every admin page: when the Printio team is asking for more access, the school's admins get a pop-up. A template
 * (not the layout) so that it is read again when moving between admin pages. Never for anyone but an org_admin, and a
 * failed read (or a database without migration 0067) shows nothing.
 */
export default async function AdminTemplate({ children }: { children: React.ReactNode }) {
  let request = null;
  let lookOn = true;
  try {
    const session = await requireOrgRole(["org_admin"]);
    const supabase = await createClient();
    const org = session.membership.organization_id;
    ({ request } = await loadOpenRequest(supabase, org));
    // No row: on.
    if (request) lookOn = (await supabase.from("support_settings").select("look_enabled").eq("organization_id", org).maybeSingle()).data?.look_enabled !== false;
  } catch {
    // Not an org admin, or the read failed: the page itself decides what to show.
  }
  return (
    <>
      {children}
      {request && <SupportRequestDialog key={request.at} request={request} lookOn={lookOn} />}
    </>
  );
}
