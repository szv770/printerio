import { Printer, TriangleAlert } from "lucide-react";
import { routes } from "@/lib/routes";
import { Card, ButtonLink, Sentences } from "@/components/ui";
import { MagicLinkForm } from "@/app/login/MagicLinkForm";
import { GoogleSignInButton } from "@/app/login/GoogleSignInButton";
import { RememberInvite } from "./RememberInvite";

export const JOIN_PROBLEMS: Record<string, { title: string; body: string }> = {
  expired: { title: "This invite has expired", body: "Ask the person who invited you to send a new one." },
  used: { title: "This invite was already used", body: "It has reached its limit. Ask the person who invited you for a new one." },
  not_found: { title: "We can't find this invite", body: "Check that the whole link was copied, or ask for a new one." },
  rate_limited: { title: "Too many tries", body: "Please wait a few minutes and open the link again." },
};

/** The join page card: centred, with the invite already filled in. */
export function JoinCard({
  code,
  orgName,
  problem,
  googleEnabled = false,
}: {
  code?: string;
  orgName: string;
  problem?: string;
  googleEnabled?: boolean;
}) {
  const p = problem ? JOIN_PROBLEMS[problem] : undefined;
  const orDivider = (
    <div className="flex items-center gap-3 text-xs text-[var(--color-muted)]">
      <div className="h-px flex-1 bg-[var(--color-border)]" />
      or
      <div className="h-px flex-1 bg-[var(--color-border)]" />
    </div>
  );
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--color-bg)] px-4 py-10">
      <Card className="w-full max-w-md p-6 sm:p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
            {p ? <TriangleAlert className="h-6 w-6" aria-hidden="true" /> : <Printer className="h-6 w-6" aria-hidden="true" />}
          </span>
          {p ? (
            <>
              <h1 className="text-xl font-semibold">{p.title}</h1>
              <p className="printio-text mt-2 text-sm text-[var(--color-muted)]">
                <Sentences>{p.body}</Sentences>
              </p>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold">
                {orgName ? `You're invited to print at ${orgName}` : "You're invited to print with Printio"}
              </h1>
              <p className="printio-text mt-2 text-sm text-[var(--color-muted)]">
                <Sentences>
                  {`${googleEnabled ? "Use your school or personal Google account, or type your email and we'll send you a sign-in link." : "Type your email and we'll send you a sign-in link."} Your invite is already filled in.`}
                </Sentences>
              </p>
            </>
          )}
        </div>
        {p ? (
          <div className="flex flex-col gap-3">
            <ButtonLink href="/join" className="w-full">
              Try a different invite
            </ButtonLink>
            <ButtonLink href={routes.login} variant="outline" className="w-full">
              Go to sign in
            </ButtonLink>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {code && <RememberInvite code={code} />}
            {googleEnabled && <GoogleSignInButton enabled inviteCode={code} />}
            {googleEnabled && orDivider}
            <MagicLinkForm inviteCode={code} />
            {!googleEnabled && orDivider}
            {!googleEnabled && <GoogleSignInButton enabled={false} />}
            <p className="text-center text-xs text-[var(--color-muted)]">
              By signing in you agree to the <a className="underline" href={routes.terms}>Terms of Service</a> and{" "}
              <a className="underline" href={routes.privacy}>Privacy Policy</a>.
            </p>
          </div>
        )}
      </Card>
    </main>
  );
}
