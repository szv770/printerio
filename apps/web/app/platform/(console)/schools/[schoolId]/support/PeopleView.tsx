import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import { Card } from "@/components/ui";
import { JOB_LIMIT, type SupportJob, type SupportPerson } from "@/lib/platform/support-data";
import { routes } from "@/lib/routes";

const ROLES: Record<string, string> = { org_admin: "Admin", approver: "Approver", staff: "Staff", student: "Student" };

/** Full help: people and the job list. Reading only; nobody's role or account can be changed from here. */
export function PeopleView({ schoolId, people, jobs }: { schoolId: string; people: SupportPerson[]; jobs: SupportJob[] }) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href={routes.platformSchool(schoolId)} prefetch={false} className="mb-2 inline-flex items-center gap-1 py-1 text-sm text-[var(--color-muted)]">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> The school
        </Link>
        <h1 className="text-2xl font-semibold">People and jobs</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">Full help. This visit and every document you open are written where the school&apos;s admin can read them.</p>
      </div>

      <section>
        <h2 className="mb-2 text-base font-semibold">Jobs</h2>
        <p className="mb-2 text-xs text-[var(--color-muted)]">The newest {JOB_LIMIT}.</p>
        {jobs.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">None.</p>
        ) : (
          <Card>
            <ul className="divide-y divide-[var(--color-border)]">
              {jobs.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="break-all font-medium">{j.document}</p>
                    <p className="text-xs text-[var(--color-muted)]">
                      {j.who}, <LocalTime iso={j.at} />. {j.pages} pages, {j.copies} {j.copies === 1 ? "copy" : "copies"}
                      {j.printer ? `, ${j.printer}` : ""}
                    </p>
                    <p className="text-xs">
                      {j.status}
                      {j.problem ? `: ${j.problem}` : ""}
                    </p>
                  </div>
                  {j.hasFile && (
                    // A plain link: opening is recorded, so it must not be loaded ahead of a click.
                    <a
                      href={routes.platformSupportFile(schoolId, j.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center px-2 font-medium text-[var(--color-primary)] underline"
                    >
                      Open
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">People</h2>
        <Card>
          <ul className="divide-y divide-[var(--color-border)]">
            {people.map((p) => (
              <li key={p.email} className="flex flex-wrap justify-between gap-x-4 py-2 text-sm first:pt-0 last:pb-0">
                <span className="min-w-0">
                  <span className="block break-words font-medium">{p.name}</span>
                  <span className="block break-all text-xs text-[var(--color-muted)]">{p.email}</span>
                </span>
                <span className="text-[var(--color-muted)]">
                  {ROLES[p.role] ?? p.role}
                  {p.active ? "" : " (not active)"}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </section>
    </div>
  );
}
