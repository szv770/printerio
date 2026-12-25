"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, CircleCheck, ExternalLink, Printer } from "lucide-react";
import { Button, buttonClass, Card, Sentences } from "@/components/ui";
import { AutoRefresh } from "@/components/home/AutoRefresh";
import { ConnectionTest } from "@/app/(dashboard)/devices/ConnectionTest";
import { codeFor, likelyCauses, printSteps, setupScreens, type SetupKind, type SetupStep } from "@/lib/devices/setup-guide";
import { routes } from "@/lib/routes";
import { CodeLine } from "./CodeLine";
import { Picture } from "./pictures";

export const textLink =
  "inline-flex min-h-11 items-center justify-center gap-1.5 self-center rounded-md px-2 text-sm font-medium text-[var(--color-primary)] hover:underline focus-visible:outline-none focus-visible:shadow-[var(--ring)]";

/** **Two stars** make a word bold. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {text.split("**").map((part, i) => (i % 2 ? <strong key={i} className="font-semibold">{part}</strong> : part))}
    </>
  );
}

/** Each sentence of a step stays together. */
function StepText({ text }: { text: string }) {
  return text.includes("**") ? <Marked text={text} /> : <Sentences>{text}</Sentences>;
}

/** One screen of the set-up: Back, a title that takes the focus, and the content. */
export function Screen({ title, sub, onBack, wide = false, children }: { title: string; sub?: string; onBack?: () => void; wide?: boolean; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo?.(0, 0);
  }, [title]);
  return (
    <div className={`mx-auto flex w-full min-w-0 flex-col gap-4 ${wide ? "" : "max-w-xl"}`}>
      {onBack && (
        <button type="button" onClick={onBack} className={`${textLink} !self-start !px-0`}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
      )}
      <div>
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold leading-8 outline-none">
          <Sentences>{title}</Sentences>
        </h1>
        {sub && (
          <p className="printio-text mt-1 text-[15px] text-[var(--color-muted)]">
            <Sentences>{sub}</Sentences>
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

export interface Created {
  deviceId: string;
  name: string;
  kind: SetupKind;
  hostname: string;
}

function StepExtra({ extra, created }: { extra: NonNullable<SetupStep["extra"]>; created: Created }) {
  const code = codeFor(created.kind, created.hostname);
  if (extra === "windows-settings")
    return (
      <div className="flex flex-col gap-1.5">
        <a href="ms-settings:printers" className={buttonClass("primary", "lg", "self-start")}>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          Open printer settings
        </a>
        <p className="printio-text text-[13px] text-[var(--color-muted)]">Nothing happens? Press the Windows key, type “printers &amp; scanners”, press Enter.</p>
      </div>
    );
  if (extra === "windows-code") return <CodeLine value={code} name="printer link" />;
  if (extra === "android-code") return <CodeLine value={code} name="printer code" />;
  if (extra === "terminal") return <CodeLine value={code} name="Terminal line" />;
  if (extra === "profile")
    return (
      // A POST on purpose: the code is a secret and must not travel in a URL.
      <form method="post" action="/api/devices/airprint-profile">
        <input type="hidden" name="hostname" value={created.hostname} />
        <input type="hidden" name="name" value="Printio" />
        <Button type="submit" size="lg" className="w-full">
          Get the printer file
        </Button>
      </form>
    );
  const field = "text-[13px] font-semibold text-[var(--color-muted)]";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className={field}>Name</p>
      <CodeLine value="Printio" name="name" />
      <p className={field}>Address</p>
      <CodeLine value={code} name="address" />
      <p className={field}>Protocol</p>
      <div role="note" className="rounded-xl bg-[var(--color-warning-soft)] p-3 text-sm text-[var(--color-warning-ink)]">
        <p className="font-semibold">Protocol must say IPPS.</p>
        <p>
          <Sentences>It starts on IPP. Change it to IPPS, or it will not print.</Sentences>
        </p>
        <p className="mt-1">
          <Sentences>Not HTTPS. The right one says IPPS in the brackets.</Sentences>
        </p>
      </div>
      <p className={field}>Queue: leave it as ipp/print</p>
    </div>
  );
}

function NumberedSteps({ steps, created }: { steps: SetupStep[]; created: Created }) {
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((s, i) => (
        <li key={i}>
          <Card className={s.picture ? "grid gap-4 md:grid-cols-2 md:gap-8" : ""}>
            <div className="flex min-w-0 flex-col gap-3">
              <div>
                {steps.length > 1 && (
                  <p className="text-[13px] font-semibold text-[var(--color-primary)]">
                    Step {i + 1} of {steps.length}
                  </p>
                )}
                <h2 className="printio-text mt-0.5 text-lg leading-6 font-medium">
                  <StepText text={s.title} />
                </h2>
                {s.note && (
                  <p className="printio-text mt-1 text-sm text-[var(--color-muted)]">
                    <Sentences>{s.note}</Sentences>
                  </p>
                )}
              </div>
              {s.extra && <StepExtra extra={s.extra} created={created} />}
            </div>
            {s.picture && <Picture id={s.picture} hostname={created.hostname} />}
          </Card>
        </li>
      ))}
    </ol>
  );
}

export function StepsScreen({ created, index, onBack, onNext, onFail }: { created: Created; index: number; onBack: () => void; onNext: () => void; onFail: () => void }) {
  const screens = setupScreens(created.kind);
  const screen = screens[index]!;
  const [aside, setAside] = useState(false);
  return (
    <Screen title={screen.title} sub={index === 0 ? "You only do this once." : undefined} onBack={onBack} wide>
      <NumberedSteps steps={screen.steps} created={created} />
      <div className="flex flex-col gap-1">
        {/* Side by side at the left on a computer, stacked on a phone. */}
        <div className="flex flex-col gap-1 md:flex-row md:flex-wrap md:items-center md:gap-4">
          <Button type="button" size="lg" variant={screen.next === "Next" ? "secondary" : "primary"} className="w-full md:w-auto md:px-8" onClick={onNext}>
            {screen.next}
          </Button>
          {screen.aside && (
            <button type="button" aria-expanded={aside} className={textLink} onClick={() => setAside((a) => !a)}>
              {screen.aside.label}
            </button>
          )}
          <button type="button" className={textLink} onClick={onFail}>
            It didn&apos;t work
          </button>
        </div>
        {screen.aside && aside && (
          <p className="printio-text rounded-xl bg-[var(--color-surface-2)] p-3 text-sm">
            <Sentences>{screen.aside.text}</Sentences>
          </p>
        )}
      </div>
    </Screen>
  );
}

export interface PrintProgress {
  first_job_at: string | null;
  first_printed_at: string | null;
}

/** How to print, and a message that turns into "It printed." by itself once the device's first page really printed. */
export function PrintScreen({
  created,
  progress,
  userId,
  onBack,
  onDone,
  onFail,
}: {
  created: Created;
  progress: PrintProgress | undefined;
  userId: string;
  onBack: () => void;
  onDone: () => void;
  onFail: () => void;
}) {
  const received = !!progress?.first_job_at;
  if (progress?.first_printed_at) {
    return (
      <Screen title="It printed." sub="You're all set.">
        <CircleCheck className="printio-pop h-12 w-12 text-[var(--color-success)]" aria-hidden="true" />
        <Button type="button" size="lg" onClick={onDone}>
          Done
        </Button>
      </Screen>
    );
  }
  return (
    <Screen title="Almost done. Print something!" onBack={onBack}>
      <AutoRefresh filter={`created_by=eq.${userId}`} moving version={`${created.deviceId}:${received}`} />
      <Card>
        <ol className="flex flex-col gap-3">
          {printSteps(created.kind).map((s, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary-soft)] text-xs font-semibold text-[var(--color-primary)]" aria-hidden="true">
                {i + 1}
              </span>
              <span className="min-w-0">
                <StepText text={s} />
              </span>
            </li>
          ))}
        </ol>
      </Card>
      <div role="status">
        <p className="printio-text flex items-center gap-2 text-sm text-[var(--color-muted)]">
          <Printer className="h-4 w-4 shrink-0" aria-hidden="true" />
          <Sentences>{received ? "We got it. Waiting for the printer..." : "Waiting for your first print..."}</Sentences>
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <Button type="button" size="lg" onClick={onDone}>
          Done
        </Button>
        <button type="button" className={textLink} onClick={onFail}>
          It didn&apos;t work
        </button>
      </div>
    </Screen>
  );
}

/** The likeliest reasons, a connection test, and "Start over". The only place the test appears. */
export function HelpScreen({
  created,
  pending,
  error,
  onBack,
  onStartOver,
}: {
  created: Created;
  pending: boolean;
  error: string | null;
  onBack: () => void;
  onStartOver: () => void;
}) {
  return (
    <Screen title="Let's fix it" onBack={onBack}>
      <Card>
        <ul className="flex flex-col divide-y divide-[var(--color-border)]">
          {likelyCauses(created.kind).map((c) => (
            <li key={c.title} className="py-3 first:pt-0 last:pb-0">
              <p className="printio-text font-semibold">{c.title}</p>
              <p className="printio-text text-sm text-[var(--color-muted)]">
                <Sentences>{c.fix}</Sentences>
              </p>
            </li>
          ))}
        </ul>
      </Card>
      <ConnectionTest deviceId={created.deviceId} hostname={created.hostname} />
      <div className="flex flex-col gap-2">
        <Button type="button" size="lg" variant="secondary" pending={pending} pendingLabel="Starting over..." onClick={onStartOver}>
          Start over
        </Button>
        <p className="printio-text text-center text-[13px] text-[var(--color-muted)]">
          <Sentences>This turns the old code off and makes a new one.</Sentences>
        </p>
        {error && (
          <p role="alert" className="text-sm text-[var(--color-danger)]">
            {error}
          </p>
        )}
        <Link href={routes.print} className={textLink}>
          Print from this website instead
        </Link>
      </div>
    </Screen>
  );
}

export function WebsiteLink({ label = "Not listed? Print from this website." }: { label?: string }) {
  return (
    <Link href={routes.print} className={`${textLink} printio-text text-center`}>
      <Sentences>{label}</Sentences>
    </Link>
  );
}

