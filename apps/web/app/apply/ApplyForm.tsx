"use client";

import Link from "next/link";
import { useActionState } from "react";
import styles from "@/components/landing/landing.module.css";
import { APPLY_LIMITS } from "@/lib/apply/form";
import { routes } from "@/lib/routes";
import { submitApplicationAction, type ApplyState } from "./actions";
import { NotOpen } from "./ApplyFrame";

// The home page is always light, so these fields do not follow the app's dark theme.
const FIELD =
  "block w-full min-h-12 rounded-xl border bg-white px-4 py-2.5 text-base text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--blue)]";

const initial: ApplyState = {};

export function ApplyForm({ stamp }: { stamp: string }) {
  const [state, action, pending] = useActionState(submitApplicationAction, initial);
  return <ApplyView stamp={stamp} state={state} action={action} pending={pending} />;
}

export function ApplyView({ stamp, state, action, pending }: { stamp: string; state: ApplyState; action?: (data: FormData) => void; pending?: boolean }) {
  if (state.closed) return <NotOpen />;
  if (state.sent) {
    return (
      <div role="status">
        <h1 className={`${styles.display} text-3xl font-extrabold leading-tight`}>Thank you</h1>
        <p className="mt-3 text-[var(--ink-2)]">A person will read what you wrote and answer you by email.</p>
        <p className="mt-6">
          <Link href={routes.home} className="inline-block py-2 underline">
            Back to the home page
          </Link>
        </p>
      </div>
    );
  }
  const v = state.values;
  const e = state.errors ?? {};
  const field = (name: "schoolName" | "contactName" | "email" | "phone" | "people" | "printers") => ({
    id: name,
    name,
    defaultValue: v?.[name],
    "aria-invalid": e[name] ? true : undefined,
    "aria-describedby": e[name] ? `${name}-error` : undefined,
    className: `${FIELD} ${e[name] ? "border-[#b42318]" : "border-[#c3cee0]"}`,
  });
  return (
    <>
      <h1 className={`${styles.display} text-3xl font-extrabold leading-tight sm:text-4xl`}>Apply for your school</h1>
      <p className="mt-3 text-[var(--ink-2)]">Tell us a little about your school. A person reads every one.</p>
      <form action={action} noValidate className="mt-7 flex flex-col gap-5">
        <Row name="schoolName" label="School name" error={e.schoolName}>
          <input {...field("schoolName")} autoComplete="organization" maxLength={APPLY_LIMITS.schoolName} required />
        </Row>
        <Row name="contactName" label="Your name" error={e.contactName}>
          <input {...field("contactName")} autoComplete="name" maxLength={APPLY_LIMITS.contactName} required />
        </Row>
        <Row name="email" label="Email" error={e.email}>
          <input {...field("email")} type="email" autoComplete="email" maxLength={APPLY_LIMITS.email} required />
        </Row>
        <Row name="phone" label="Phone" hint="optional" error={e.phone}>
          <input {...field("phone")} type="tel" autoComplete="tel" maxLength={APPLY_LIMITS.phone} />
        </Row>
        <Row name="people" label="About how many people will print?" error={e.people}>
          <input {...field("people")} inputMode="numeric" maxLength={7} required />
        </Row>
        <Row name="printers" label="About how many printers?" error={e.printers}>
          <input {...field("printers")} inputMode="numeric" maxLength={5} required />
        </Row>
        <Row name="note" label="Anything else?" hint="optional" error={e.note}>
          <textarea
            id="note"
            name="note"
            rows={4}
            maxLength={APPLY_LIMITS.note}
            defaultValue={v?.note}
            aria-invalid={e.note ? true : undefined}
            aria-describedby={e.note ? "note-error" : undefined}
            className={`${FIELD} ${e.note ? "border-[#b42318]" : "border-[#c3cee0]"}`}
          />
        </Row>

        <div>
          <label className="flex min-h-12 items-start gap-3">
            <input type="checkbox" name="agree" required defaultChecked={v?.agree} className="mt-0.5 h-6 w-6 shrink-0 accent-[var(--blue)]" />
            <span>
              I agree to the{" "}
              <a href={routes.terms} target="_blank" rel="noreferrer" className="underline">
                Terms
              </a>{" "}
              and the{" "}
              <a href={routes.privacy} target="_blank" rel="noreferrer" className="underline">
                Privacy Policy
              </a>
              .
            </span>
          </label>
          {e.agree && <Problem id="agree-error">{e.agree}</Problem>}
        </div>

        {/* A field people never see or reach. Only a robot fills it in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label>
            Leave this empty
            <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        <input type="hidden" name="shown" value={stamp} />

        {state.error && <Problem id="form-error">{state.error}</Problem>}
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-12 items-center justify-center rounded-full bg-[var(--blue)] px-6 font-semibold text-white hover:bg-[#0752b3] disabled:opacity-60"
        >
          {pending ? "Sending..." : "Send"}
        </button>
      </form>
    </>
  );
}

function Row({ name, label, hint, error, children }: { name: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={name} className="mb-1.5 block font-semibold">
        {label}
        {hint && <span className="ml-1.5 font-normal text-[var(--ink-2)]">({hint})</span>}
      </label>
      {children}
      {error && <Problem id={`${name}-error`}>{error}</Problem>}
    </div>
  );
}

function Problem({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-1.5 text-sm font-medium text-[#b42318]">
      {children}
    </p>
  );
}
