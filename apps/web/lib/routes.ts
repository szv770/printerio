/**
 * Centralized internal route paths. Nothing in app/** should hardcode an
 * href/redirect string for one of these routes - import from here instead,
 * so renaming or restructuring a route is a one-line change, not a grep
 * across every Link/redirect/revalidatePath call.
 *
 * Keep this in sync with the actual app/ directory structure by hand - Next.js
 * has no built-in typed-route export we can generate this from yet.
 */
export const routes = {
  /** The public home page: shown to everyone, signed in or not. */
  home: "/",
  /** "Take me to my own home": signs-in people go to their dashboard or admin, others to login. Use this for every internal redirect that used to mean "home". */
  start: "/go",
  login: "/login",
  authCallback: "/auth/callback",
  noAccess: "/no-access",
  /** One time, right after joining: choose a display name (the print code is made from it). */
  welcome: "/welcome",
  privacy: "/privacy",
  terms: "/terms",
  /** "Apply for your school": public, no account needed. */
  apply: "/apply",

  dashboard: "/home",
  print: "/print",
  jobs: "/jobs",
  job: (jobId: string) => `/jobs/${jobId}`,
  /** The print page filled in from an earlier job (its file and every choice). */
  printAgain: (jobId: string) => `/print?again=${encodeURIComponent(jobId)}`,
  /** Opens a job's stored PDF (sender and same-organization admins/approvers): which = the original, or "sent" (what went to the printer). */
  jobFile: (jobId: string, which: "original" | "sent") => `/jobs/${jobId}/file?which=${which}`,
  profile: "/profile",
  devices: "/devices",
  usage: "/usage",

  admin: "/admin",
  adminApprovals: "/admin/approvals",
  adminJobs: "/admin/jobs",
  adminUsers: "/admin/users",
  adminUserDetail: (userId: string) => `/admin/users/${userId}`,
  adminGroups: "/admin/groups",
  adminInvites: "/admin/invites",
  adminQuotas: "/admin/quotas",
  adminSettings: "/admin/settings",
  adminStorage: "/admin/storage",
  adminFonts: "/admin/fonts",
  adminPolicies: "/admin/policies",
  adminPrinters: "/admin/printers",
  adminPrintersSetup: "/admin/printers/setup",
  printerAccess: (printerId: string) => `/printers/${printerId}/access`,
  adminAgents: "/admin/agents",
  adminAgentDetail: (agentId: string) => `/admin/agents/${agentId}`,
  adminAudit: "/admin/audit",
  /** "Help from Printio": the school's admin lets the team in, or stops it. */
  adminSupport: "/admin/support",
  adminDevices: "/admin/devices",
  adminReports: "/admin/reports",

  // Platform-level super-admin console (docs/architecture.md sec 2.1/2.2) -
  // separate from /admin, which is scoped to a single organization.
  platform: "/platform",
  platformSchool: (schoolId: string) => `/platform/schools/${schoolId}`,
  platformSupportPeople: (schoolId: string) => `/platform/schools/${schoolId}/support/people`,
  /** Full help only: opens one job's stored PDF, and records it. */
  platformSupportFile: (schoolId: string, jobId: string) => `/platform/schools/${schoolId}/support/file/${jobId}`,
  platformTwoStep: "/platform/two-step",
  platformNewOrganization: "/platform/organizations/new",
  platformSuperAdmins: "/platform/super-admins",
  platformApplications: "/platform/applications",
  platformApplication: (id: string) => `/platform/applications/${id}`,
  /** "Add a school" filled in from an application. */
  platformApprove: (id: string) => `/platform/organizations/new?application=${encodeURIComponent(id)}`,
} as const;

/** API routes the Agent and the admin dashboard call - kept alongside the
 *  page routes for the same reason. See docs/agent-api.md for the full
 *  request/response contract of the agents.* group. */
export const apiRoutes = {
  agentsRegister: "/api/agents/register",
  agentsHeartbeat: "/api/agents/heartbeat",
  agentsJobsClaimable: "/api/agents/jobs/claimable",
  agentJobClaim: (jobId: string) => `/api/agents/jobs/${jobId}/claim`,
  agentJobDownloadUrl: (jobId: string) => `/api/agents/jobs/${jobId}/download-url`,
  agentJobStatus: (jobId: string) => `/api/agents/jobs/${jobId}/status`,
  agentsCommands: "/api/agents/commands",
  agentCommandAck: (commandId: string) => `/api/agents/commands/${commandId}/ack`,
  adminCommands: "/api/admin/commands",
  cronSweep: "/api/cron/sweep",
} as const;
