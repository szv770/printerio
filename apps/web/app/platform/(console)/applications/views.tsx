import Link from "next/link";
import { ArrowLeft, ChevronRight, Inbox } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import { timeAgo } from "@/lib/home/format";
import { STATUS_WORDS, type ApplicationRow, type ApplicationStatus, type FirstAdminInvite } from "@/lib/platform/applications";
import { mailtoLink } from "@/lib/platform/first-admin";
import { routes } from "@/lib/routes";
import { FirstAdminInviteCard } from "../organizations/new/FirstAdminInviteCard";
import { DecisionButton, NewInviteButton, TakingSwitch, TeamNote } from "./controls";

const TONE = { new: "accent", approved: "success", declined: "neutral" } as const;

function StatusBadge({ status }: { status: string }) {
  const s = status as ApplicationStatus;
  return <Badge tone={TONE[s]}>{STATUS_WORDS[s]}</Badge>;
}

const size = (a: ApplicationRow) =>
  `${a.people_estimate} ${a.people_estimate === 1 ? "person" : "people"}, ${a.printers_estimate} ${a.printers_estimate === 1 ? "printer" : "printers"}`;

export function ApplicationsView({
  applications,
  taking,
  isOwner,
  now,
}: {
  applications: ApplicationRow[];
  taking: boolean;
  isOwner: boolean;
  now: Date;
}) {
  return (
    <div>
      <PageHeader title="Applications" description="Schools that asked for Printio. New ones are first." />
      <Card className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">Taking applications: {taking ? "On" : "Off"}</h2>
            <p className="text-sm text-[var(--color-muted)]">
              {taking ? "Anyone can fill in the form. The home page links to it." : "The form says it is not open yet."}
              {!isOwner && " Only the Owner changes this."}
            </p>
          </div>
          {isOwner && <TakingSwitch taking={taking} />}
        </div>
        <p className="mt-2 break-all text-sm">
          <a href={routes.apply} target="_blank" rel="noreferrer" className="inline-block py-1 underline">
            See the form
          </a>
        </p>
      </Card>

      {applications.length === 0 ? (
        <EmptyState icon={Inbox} message="No applications yet." />
      ) : (
        <ul className="flex flex-col gap-3">
          {applications.map((a) => (
            <li key={a.id}>
              <Link href={routes.platformApplication(a.id)} className="block">
                <Card className="hover:border-[var(--color-primary)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words font-semibold">{a.school_name}</h3>
                      <p className="break-words text-sm">{a.contact_name}</p>
                      <p className="break-words text-sm text-[var(--color-muted)]">{a.email}</p>
                      <p className="mt-1 text-sm text-[var(--color-muted)]">
                        {size(a)}. Sent {timeAgo(a.created_at, now)}.
                      </p>
                    </div>
                    <span className="flex shrink-0 items-center gap-1">
                      <StatusBadge status={a.status} />
                      <ChevronRight className="h-4 w-4 text-[var(--color-muted)]" aria-hidden="true" />
                    </span>
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--color-muted)]">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{children}</dd>
    </div>
  );
}

export function ApplicationView({
  application: a,
  answeredBy,
  invite,
}: {
  application: ApplicationRow;
  answeredBy: string | null;
  invite: FirstAdminInvite | null;
}) {
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div>
        <Link href={routes.platformApplications} className="mb-2 inline-flex items-center gap-1 py-1 text-sm text-[var(--color-muted)]">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Applications
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-2xl font-semibold">{a.school_name}</h1>
          <StatusBadge status={a.status} />
        </div>
        {a.answered_at && (
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {STATUS_WORDS[a.status as ApplicationStatus]} by {answeredBy ?? "somebody no longer on the team"}, <LocalTime iso={a.answered_at} />
          </p>
        )}
      </div>

      <Card>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Fact label="Name">{a.contact_name}</Fact>
          <Fact label="Email">
            <a className="break-all underline" href={mailtoLink(a.email, `Printio for ${a.school_name}`)}>
              {a.email}
            </a>
          </Fact>
          <Fact label="Phone">{a.phone ?? "Not given"}</Fact>
          <Fact label="Size">{size(a)}</Fact>
          <Fact label="Sent">
            <LocalTime iso={a.created_at} />
          </Fact>
          <div className="sm:col-span-2">
            <Fact label="Their note">{a.note ?? "None"}</Fact>
          </div>
        </dl>
      </Card>

      {a.status === "new" && (
        <div className="flex flex-wrap items-start gap-2">
          <Link href={routes.platformApprove(a.id)} className={buttonClass("primary")}>
            Approve
          </Link>
          <DecisionButton applicationId={a.id} decision="decline" />
        </div>
      )}
      {a.status === "declined" && <DecisionButton applicationId={a.id} decision="undo" />}
      {a.status === "approved" && a.organization_id && (
        <>
          <p className="text-sm">
            <Link href={routes.platformSchool(a.organization_id)} className="inline-block py-2 underline">
              Open the school
            </Link>
          </p>
          {invite?.status === "active" && (
            <FirstAdminInviteCard code={invite.code} email={invite.email} schoolName={a.school_name} contactName={a.contact_name} />
          )}
          {invite?.status === "used" && <p className="text-sm text-[var(--color-muted)]">The first admin has used their invite.</p>}
          {invite?.status !== "active" && invite?.status !== "used" && <NewInviteButton applicationId={a.id} />}
        </>
      )}
      {a.status === "approved" && !a.organization_id && <p className="text-sm text-[var(--color-muted)]">The school made from this has been removed.</p>}

      <TeamNote applicationId={a.id} note={a.team_note ?? ""} />
    </div>
  );
}
