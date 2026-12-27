import { notFound } from "next/navigation";
import { DevicesPreview, JobListPreview, JobPreview, PrintPreview, ProfilePreview, UsagePreview } from "./member-pages";
import { GroupsPreview, InvitesPreview, SetupStatusPreview, MemberAccessPreview, PrintersPreview, ServerDetailPreview, ServersPreview, UpdateBannerPreview, UserDevicesPreview, UsersPreview } from "./admin-a";
import { ActivityPreview, AllJobsPreview, ApprovalsPreview, FilesPreview, LimitsPreview, ReportsPreview, RulesPreview } from "./admin-b";
import { SetupWizard } from "@/app/admin/printers/setup/SetupWizard";
import { JoinCard } from "@/app/join/JoinCard";
import { WelcomeCard } from "@/app/welcome/WelcomeCard";
import { PwaPreviewSection } from "./pwa";
import { DailyStudyPreview } from "./daily";
import { BookletPreviewSection } from "./booklet";
import { AdminHomeSection, TeacherHomeSection } from "./homes";
import { PrinterStatusPreview } from "./printer-status";
import { PlatformPreview } from "./platform";
import {
  AdminSection,
  JobsSection,
  MemberSection,
  PrimitivesSection,
  SettingsSection,
} from "./sections";

/**
 * DEV-ONLY visual preview: every shell/page-chrome piece with hard-coded
 * sample data and no auth or database calls, so the UI can be looked at (and
 * screenshotted) without signing in. 404s everywhere except `next dev`.
 * Pick a section with ?section=admin|adminhome|teacher|printerstatus|member|settings|primitives|jobs|print|job|joblist|devices|usage|profile|users|groups|invites|platform|platformschool|platformtwostep|printers|servers|serverdetail|updatebanner|userdevices|rules|limits|reports|activity|approvals|files|alljobs (+ &shell=admin, &variant=...).
 * Admin/member accept ?path=/admin/reports to pretend to be on that page.
 */
export default async function PreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ side?: string; section?: string; path?: string; shell?: string; variant?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { section = "admin", path, shell, variant, side } = await searchParams;
  switch (section) {
    case "platform":
      return <PlatformPreview page="schools" variant={variant} />;
    case "platformschool":
      return <PlatformPreview page="school" variant={variant} />;
    // ?variant=told|taken|school|solved
    case "warnings":
      return <AdminHomeSection variant="clear" warnings={variant ?? "told"} />;
    case "warningsbusy":
      return <AdminHomeSection warnings={variant ?? "told"} />;
    case "platformtwostep":
      return <PlatformPreview page="twostep" />;
    case "wizard":
      return (
        <div className="mx-auto max-w-3xl p-4">
          <SetupWizard printers={[]} agents={[{ id: "a1", name: "MLM Office", status: "active", lastSeenAt: new Date().toISOString(), discoveredQueues: [] }]} claimedQueues={{}} defaultBookletBindingSide="left" />
        </div>
      );
    case "join":
      return <JoinCard code="a1b2c3d4e5f6" orgName="Beth Rivkah" problem={variant === "google" ? undefined : variant} googleEnabled={variant === "google"} />;
    case "welcome":
      return <WelcomeCard suggestedName="Mendel Levi" />;
    case "daily":
      return <DailyStudyPreview />;
    case "pwa":
      return <PwaPreviewSection variant={variant} />;
    case "booklet":
      return <BookletPreviewSection side={side === "right" ? "right" : "left"} />;
    case "print":
      return <PrintPreview shell={shell} variant={variant} />;
    case "job":
      return <JobPreview shell={shell} variant={variant} />;
    case "joblist":
      return <JobListPreview shell={shell} />;
    case "devices":
      return <DevicesPreview shell={shell} variant={variant} />;
    case "usage":
      return <UsagePreview shell={shell} variant={variant} />;
    case "profile":
      return <ProfilePreview shell={shell} />;
    case "users":
      return <UsersPreview variant={variant} />;
    case "groups":
      return <GroupsPreview />;
    case "setupstatus":
      return <SetupStatusPreview />;
    case "memberaccess":
      return <MemberAccessPreview variant={variant} />;
    case "invites":
      return <InvitesPreview />;
    case "printers":
      return <PrintersPreview variant={variant} />;
    case "servers":
      return <ServersPreview />;
    case "serverdetail":
      return <ServerDetailPreview variant={variant} />;
    case "updatebanner":
      return <UpdateBannerPreview />;
    case "userdevices":
      return <UserDevicesPreview variant={variant} />;
    case "rules":
      return <RulesPreview variant={variant} />;
    case "limits":
      return <LimitsPreview variant={variant} />;
    case "reports":
      return <ReportsPreview variant={variant} />;
    case "activity":
      return <ActivityPreview variant={variant} />;
    case "approvals":
      return <ApprovalsPreview variant={variant} />;
    case "files":
      return <FilesPreview variant={variant} />;
    case "alljobs":
      return <AllJobsPreview variant={variant} />;
    case "adminhome":
      return <AdminHomeSection />;
    case "adminclear":
      return <AdminHomeSection variant="clear" />;
    case "adminsetup":
      return <AdminHomeSection variant="setup" />;
    case "teacher":
      return <TeacherHomeSection />;
    case "printerstatus":
      return <PrinterStatusPreview />;
    case "teachernoquota":
      return <TeacherHomeSection variant="noquota" />;
    case "teacherempty":
      return <TeacherHomeSection variant="empty" />;
    case "member":
      return <MemberSection path={path ?? "/jobs"} />;
    case "settings":
      return <SettingsSection />;
    case "primitives":
      return <PrimitivesSection />;
    case "jobs":
      return <JobsSection />;
    default:
      return <AdminSection path={path ?? "/admin"} />;
  }
}
