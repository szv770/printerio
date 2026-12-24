"use client";

import { useActionState } from "react";
import { Button, Card, FieldLabel, FormError, Input } from "@/components/ui";
import { startSetupAction, verifyCodeAction, type TwoStepState } from "./actions";

const initial: TwoStepState = {};

export function TwoStepForm({ hasFactor, preview }: { hasFactor: boolean; preview?: TwoStepState["setup"] }) {
  const [started, start, starting] = useActionState(startSetupAction, { setup: preview } as TwoStepState);
  const [checked, verify, verifying] = useActionState(verifyCodeAction, initial);
  const setup = started.setup;

  return (
    <Card>
      {!hasFactor && !setup && (
        <form action={start} className="flex flex-col gap-3">
          <p className="text-sm">
            The dashboard needs a second step. You need an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or
            the iPhone&apos;s Passwords app). This is set up once.
          </p>
          <FormError message={started.error} />
          <div>
            <Button type="submit" pending={starting} pendingLabel="One moment...">
              Set it up
            </Button>
          </div>
        </form>
      )}
      {(hasFactor || setup) && (
        <form action={verify} className="flex flex-col gap-3">
          {setup && (
            <>
              <p className="text-sm">1. In the authenticator app choose to add an account, and scan this picture.</p>
              {/* A data: URL from the Auth server; next/image has nothing to add. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setup.qr} alt="QR code for your authenticator app" className="h-48 w-48 self-center rounded-lg bg-white p-2" />
              <p className="text-xs text-[var(--color-muted)]">
                Cannot scan it? Type this key into the app instead: <span className="break-all font-mono">{setup.secret}</span>
              </p>
              <p className="text-sm">2. Type the 6 digits the app now shows.</p>
              <input type="hidden" name="factorId" value={setup.factorId} />
            </>
          )}
          <div>
            <FieldLabel htmlFor="code">Code from your authenticator app</FieldLabel>
            <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus />
          </div>
          <FormError message={checked.error} />
          <div>
            <Button type="submit" pending={verifying} pendingLabel="Checking...">
              Continue
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
