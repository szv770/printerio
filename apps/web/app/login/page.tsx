import { Card, Sentences } from "@/components/ui";
import { routes } from "@/lib/routes";
import { isGoogleSignInEnabled } from "@/lib/auth/google-provider";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { PendingShareBanner } from "@/components/pwa/PendingShareBanner";
import { MagicLinkForm } from "./MagicLinkForm";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const { reason } = await searchParams;
  const googleEnabled = await isGoogleSignInEnabled();

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-0 px-4">
      <div className="w-full max-w-sm">
        <PendingShareBanner where="login" />
      </div>
      <Card className="w-full max-w-sm text-center shadow-sm">
        <h1 className="mb-2 text-2xl font-semibold">Printio</h1>
        <p className="printio-text mb-4 text-sm text-[var(--color-muted)]">Sign in to upload and track print jobs.</p>
        {reason === "reauth_required" && (
          <p className="mb-4 rounded-lg border border-[var(--color-warning)] px-3 py-2 text-sm text-[var(--color-warning)]">
            <Sentences>{"For your security, please sign in again - it's been more than 30 days since your last sign-in."}</Sentences>
          </p>
        )}
        {reason === "link_invalid" && (
          <p role="alert" className="mb-4 rounded-lg border border-[var(--color-warning)] px-3 py-2 text-sm text-[var(--color-warning)]">
            <Sentences>That sign-in link did not work or has expired. Request a new one.</Sentences>
          </p>
        )}
        <GoogleSignInButton enabled={googleEnabled} />
        <div className="my-4 flex items-center gap-3 text-xs text-[var(--color-muted)]">
          <div className="h-px flex-1 bg-[var(--color-border)]" />
          or
          <div className="h-px flex-1 bg-[var(--color-border)]" />
        </div>
        <MagicLinkForm />
        <p className="mt-4 text-xs text-[var(--color-muted)]">
          By signing in you agree to the <a className="underline" href={routes.terms}>Terms of Service</a> and{" "}
          <a className="underline" href={routes.privacy}>Privacy Policy</a>.
        </p>
      </Card>
    </main>
  );
}
