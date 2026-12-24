"use client";

import { useActionState } from "react";
import { Button, Card, Field, FormError, Input } from "@/components/ui";
import { saveWelcomeNameAction, type WelcomeState } from "./actions";

const initialState: WelcomeState = {};

/** `suggestedName`: the name from the Google account, if there is one; the person can change it. */
export function WelcomeCard({ suggestedName }: { suggestedName: string }) {
  const [state, formAction, pending] = useActionState(saveWelcomeNameAction, initialState);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--color-bg)] px-4 py-10">
      <Card className="w-full max-w-md p-6 sm:p-8">
        <h1 className="text-center text-xl font-semibold">What&apos;s your name?</h1>
        <p className="mb-6 mt-2 text-center text-sm text-[var(--color-muted)]">Use your first and last name, so people know whose pages are whose.</p>
        <form action={formAction} className="flex flex-col gap-4" aria-busy={pending}>
          <Field label="Display name" htmlFor="displayName" help="Your initials are printed small on your pages.">
            <Input
              id="displayName"
              name="displayName"
              defaultValue={suggestedName}
              autoComplete="name"
              autoFocus
              required
              maxLength={80}
              disabled={pending}
              aria-describedby="displayName-desc"
            />
          </Field>
          <FormError message={state.error} />
          <Button type="submit" className="w-full" pending={pending} pendingLabel="Saving...">
            Continue
          </Button>
        </form>
      </Card>
    </main>
  );
}
