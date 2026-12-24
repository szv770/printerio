/** The platform team (docs/PLAN-MANY-SCHOOLS.md sec 2). super_admin is the Owner: the database name predates the roles. */
export const TEAM_ROLES = ["super_admin", "developer", "secretary"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const ROLE_NAMES: Record<TeamRole, string> = { super_admin: "Owner", developer: "Developer", secretary: "Secretary" };

export function isTeamRole(value: unknown): value is TeamRole {
  return (TEAM_ROLES as readonly unknown[]).includes(value);
}
