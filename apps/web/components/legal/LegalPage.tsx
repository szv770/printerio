import { Card } from "@/components/ui";
import { routes } from "@/lib/routes";

/** Public contact address shown on the legal pages. */
export const LEGAL_CONTACT = "admin@printio.app";

export function LegalContact() {
  return (
    <a href={`mailto:${LEGAL_CONTACT}`} className="underline underline-offset-2">
      {LEGAL_CONTACT}
    </a>
  );
}

/** Shown on both legal pages. Change it whenever their wording changes. */
export const LEGAL_UPDATED = "December 25, 2026";

export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-start justify-center bg-[var(--color-bg)] px-4 py-10">
      <Card className="w-full max-w-3xl space-y-4 p-6 text-sm leading-6 sm:p-8">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-[var(--color-muted)]">Last updated {LEGAL_UPDATED}</p>
        </div>
        {children}
        <p className="flex flex-wrap gap-4 border-t border-[var(--color-border)] pt-4">
          <a className="text-[var(--color-primary)] underline" href={routes.privacy}>Privacy Policy</a>
          <a className="text-[var(--color-primary)] underline" href={routes.terms}>Terms of Service</a>
          <a className="text-[var(--color-primary)] underline" href={routes.home}>Printio home</a>
        </p>
      </Card>
    </main>
  );
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="pt-2 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function LegalList({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc space-y-1 pl-5">{children}</ul>;
}
