import Link from "next/link";
import { redirect } from "next/navigation";
import { signOutAction } from "@/lib/auth/actions";
import { secondStep } from "@/lib/platform/access";
import { platformPersonPage } from "@/lib/platform/page-guard";
import { routes } from "@/lib/routes";
import { TwoStepForm } from "./TwoStepForm";

export default async function TwoStepPage() {
  const session = await platformPersonPage();
  const step = await secondStep(session.userId);
  if (step.done) redirect(routes.platform);

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-4 py-8">
      <div>
        <h1 className="text-xl font-semibold">Second sign-in step</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">Signed in as {session.email}. Only the platform dashboard asks for this.</p>
      </div>
      <TwoStepForm hasFactor={step.hasFactor} />
      <p className="text-xs text-[var(--color-muted)]">Lost your phone? An Owner removes the old setup in the database, then you set it up again.</p>
      <div className="flex justify-between text-sm">
        <Link href={routes.start} className="py-2">
          Back to app
        </Link>
        <form action={signOutAction}>
          <button type="submit" className="py-2 text-[var(--color-muted)]">
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
