import { platformPage } from "@/lib/platform/page-guard";
import { TEAM_ROLES, isTeamRole } from "@/lib/platform/roles";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { PageHeader } from "@/components/ui";
import { TeamPanel } from "./SuperAdminsPanel";

export default async function TeamPage() {
  const session = await platformPage(["super_admin"]);
  const supabase = createServiceRoleClient();

  const { data: people } = await supabase
    .from("profiles")
    .select("id, email, display_name, platform_role, created_at")
    .in("platform_role", [...TEAM_ROLES])
    .order("created_at", { ascending: true });

  return (
    <div>
      <PageHeader
        title="Team"
        description="Who can open this dashboard. Only an Owner can add or remove people. Nobody here can see any school's documents."
      />
      <TeamPanel
        currentUserId={session.userId}
        people={(people ?? []).flatMap((p) =>
          isTeamRole(p.platform_role) ? [{ userId: p.id, email: p.email, displayName: p.display_name, role: p.platform_role }] : [],
        )}
      />
    </div>
  );
}
