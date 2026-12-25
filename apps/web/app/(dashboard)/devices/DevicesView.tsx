"use client";

import { useActionState, useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { Laptop, Monitor, MonitorSmartphone, Smartphone, Tablet, type LucideIcon } from "lucide-react";
import {
  Button,
  ButtonLink,
  Card,
  Collapsible,
  FieldError,
  FieldLabel,
  FormError,
  FormSuccess,
  PageHeader,
  Sentences,
  StatusDot,
  Textarea,
  type StatusTone,
} from "@/components/ui";
import { HelpScreen, PrintScreen, Screen, StepsScreen, textLink, WebsiteLink, type Created } from "@/components/devices/setup/SetupScreens";
import { ISSUE_KINDS, issueKindLabel, MAX_ISSUE_NOTE } from "@/lib/devices/admin";
import { deviceStatus, deviceTypeLabel } from "@/lib/devices/present";
import { detectSetup, kindOf, OTHER_KINDS, setupScreens, thingWord, type Detected, type SetupKind } from "@/lib/devices/setup-guide";
import { routes } from "@/lib/routes";
import { LocalTime } from "../jobs/LocalTime";
import {
  addDeviceAction,
  deleteDeviceAction,
  reportIssueAction,
  revokeDeviceAction,
  startOverAction,
  type DeleteDeviceState,
  type ReportIssueState,
  type RevokeDeviceState,
} from "./actions";

export interface DeviceItem {
  id: string;
  name: string;
  device_type: string;
  created_at: string;
  revoked_at: string | null;
  last_seen_at: string | null;
  first_job_at: string | null;
  first_printed_at: string | null;
  /** Problems this member reported that nobody has resolved yet. */
  open_issues?: number;
}

const ICONS: Record<string, LucideIcon> = { windows: Monitor, android: Smartphone, chromebook: Laptop, iphone: Tablet, mac: Laptop };

const noopSubscribe = () => () => {};

function DeviceTypeIcon({ type, className }: { type: string; className?: string }) {
  const Icon = ICONS[type] ?? MonitorSmartphone;
  return <Icon className={className} aria-hidden="true" />;
}

const revokeInitial: RevokeDeviceState = {};
const deleteInitial: DeleteDeviceState = {};
const reportInitial: ReportIssueState = {};

/** What the set-up is for: a new code, or a fresh one in place of an unfinished device. */
interface Target {
  kind: SetupKind;
  replaceId?: string;
}

type View = { at: "home" } | { at: "choose" } | ({ at: "elsewhere" } & Target) | { at: "steps"; index: number } | { at: "print" } | { at: "help"; from: View };

/** The two server calls of the set-up (the dev preview passes made-up ones). */
export interface SetupApi {
  add: typeof addDeviceAction;
  startOver: typeof startOverAction;
}

export function DevicesView({
  devices,
  userId,
  userAgent = "",
  feedback,
  api = { add: addDeviceAction, startOver: startOverAction },
}: {
  devices: DeviceItem[];
  userId: string;
  /** From the request, so the button says the right thing on the first paint. */
  userAgent?: string;
  /** The "Did it come out OK?" card, shown on the first screen only. */
  feedback?: ReactNode;
  api?: SetupApi;
}) {
  // The browser can tell an iPad from a Mac (touch), which the request alone cannot.
  const detected = useSyncExternalStore<Detected>(
    noopSubscribe,
    () => detectSetup(navigator.userAgent, navigator.maxTouchPoints),
    () => detectSetup(userAgent),
  );
  const mine = kindOf(detected);
  const [view, setView] = useState<View>({ at: "home" });
  // The code lives here only, in memory: never in a URL, storage or a log. Leaving the page forgets it.
  const [created, setCreated] = useState<Created | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const home = () => {
    setError(null);
    setView({ at: "home" });
  };

  function make({ kind, replaceId }: Target) {
    // Never two codes: going back and pressing the button again shows the same one.
    const kept = created && devices.find((d) => d.id === created.deviceId)?.revoked_at == null ? created : null;
    if (!replaceId && kept?.kind === kind) return setView({ at: "steps", index: 0 });
    setError(null);
    startTransition(async () => {
      const form = new FormData();
      if (replaceId) form.set("deviceId", replaceId);
      else {
        form.set("deviceType", kind);
        if (kind === "iphone" && detected === "ipad") form.set("ipad", "1");
      }
      const res = await (replaceId ? api.startOver : api.add)({}, form);
      if (!res.created) return setError(res.error ?? "Something went wrong. Try again.");
      setCreated({ deviceId: res.created.deviceId, name: res.created.name, kind, hostname: res.created.hostname });
      setView({ at: "steps", index: 0 });
    });
  }

  /** Setting up something else than what is in your hand: say to do it there, with a way to carry on anyway. */
  function choose(target: Target) {
    if (mine && target.kind !== mine) setView({ at: "elsewhere", ...target });
    else make(target);
  }

  const failure = error && (
    <p role="alert" className="printio-text text-center text-sm text-[var(--color-danger)]">
      <Sentences>{error}</Sentences>
    </p>
  );

  if (view.at === "choose") {
    return (
      <Screen title="What are you setting up?" onBack={home}>
        <div className="flex flex-col gap-2">
          {OTHER_KINDS.filter((o) => o.kind !== mine).map((o) => (
            <Button key={o.kind} type="button" size="lg" variant="secondary" disabled={pending} onClick={() => choose({ kind: o.kind })}>
              <DeviceTypeIcon type={o.kind} className="h-5 w-5" />
              {o.label}
            </Button>
          ))}
        </div>
        {failure}
        <WebsiteLink />
      </Screen>
    );
  }

  if (view.at === "elsewhere") {
    const thing = thingWord(view.kind);
    return (
      <Screen title={`Set it up on that ${thing}`} sub={`Open Printio on that ${thing}. Then tap “Set up this ${thing}”.`} onBack={home}>
        {failure}
        <button type="button" className={textLink} disabled={pending} onClick={() => make(view)}>
          Continue here anyway
        </button>
      </Screen>
    );
  }

  if (view.at !== "home" && created) {
    const help = () => setView({ at: "help", from: view });
    if (view.at === "steps") {
      const last = view.index === setupScreens(created.kind).length - 1;
      return (
        <StepsScreen
          key={view.index}
          created={created}
          index={view.index}
          onBack={() => (view.index === 0 ? home() : setView({ at: "steps", index: view.index - 1 }))}
          onNext={() => setView(last ? { at: "print" } : { at: "steps", index: view.index + 1 })}
          onFail={help}
        />
      );
    }
    if (view.at === "print") {
      return (
        <PrintScreen
          created={created}
          progress={devices.find((d) => d.id === created.deviceId)}
          userId={userId}
          onBack={() => setView({ at: "steps", index: setupScreens(created.kind).length - 1 })}
          onDone={() => {
            setCreated(null);
            home();
          }}
          onFail={help}
        />
      );
    }
    return (
      <HelpScreen
        created={created}
        pending={pending}
        error={error}
        onBack={() => setView(view.from)}
        onStartOver={() => make({ kind: created.kind, replaceId: created.deviceId })}
      />
    );
  }

  const thing = mine ? thingWord(mine, detected === "ipad") : "";
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Print from your phone or computer" description="Set it up once. After that, use the normal Print button in any app." />
      {feedback}
      <div className="flex flex-col gap-1">
        {mine === "mac" ? (
          // No Mac has connected yet, so the website comes first.
          <>
            <ButtonLink href={routes.print} size="lg">
              Print from this website
            </ButtonLink>
            <button type="button" className={textLink} disabled={pending} onClick={() => make({ kind: "mac" })}>
              Try to set up this Mac
            </button>
          </>
        ) : mine ? (
          <Button type="button" size="lg" pending={pending} pendingLabel="Getting ready..." onClick={() => make({ kind: mine })}>
            Set up this {thing}
          </Button>
        ) : (
          <Button type="button" size="lg" onClick={() => setView({ at: "choose" })}>
            Choose what to set up
          </Button>
        )}
        {mine && (
          <button type="button" className={textLink} onClick={() => setView({ at: "choose" })}>
            I&apos;m setting up something else
          </button>
        )}
        {/* On a Mac the big button above already is this. */}
        {mine !== "mac" && <WebsiteLink label="Or print from this website" />}
        {failure}
      </div>

      <h2 className="mt-6 mb-3 text-sm font-semibold text-[var(--color-muted)]">Your phones and computers</h2>
      {devices.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-muted)]">Nothing here yet.</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {devices.map((d) => (
            <DeviceRowItem
              key={d.id}
              device={d}
              busy={pending}
              onStartOver={() => choose({ kind: d.device_type as SetupKind, replaceId: d.id })}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The status word for the right of a closed row: short, so the name keeps its room on a phone. */
const SHORT_STATUS: Record<string, string> = { revoked: "Off", created: "Not connected", connected: "Not printed yet", job_received: "First print", printed: "Printed" };

function statusTone(tone: "neutral" | "success" | "warning"): StatusTone {
  return tone;
}

function DeviceRowItem({ device, onStartOver, busy }: { device: DeviceItem; onStartOver: () => void; busy: boolean }) {
  const status = deviceStatus(device);
  const revoked = status.key === "revoked";
  const [confirming, setConfirming] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [state, formAction, pending] = useActionState(revokeDeviceAction, revokeInitial);
  const hasIssue = !revoked && (device.open_issues ?? 0) > 0;

  return (
    <li className={revoked ? "opacity-70" : ""}>
      <Collapsible
        id={`device-${device.id}`}
        title={device.name}
        icon={<DeviceTypeIcon type={device.device_type} className="h-4 w-4" />}
        summary={
          <>
            {deviceTypeLabel(device.device_type)}
            {hasIssue ? " · problem reported" : ""}
          </>
        }
        badge={<StatusDot tone={statusTone(status.tone)}>{SHORT_STATUS[status.key] ?? status.label}</StatusDot>}
        headingLevel={3}
      >
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="text-[13px] text-[var(--color-muted)]">Added</dt>
              <dd className="mt-0.5 font-medium">
                <LocalTime iso={device.created_at} mode="date" />
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-[13px] text-[var(--color-muted)]">Status</dt>
              <dd className="mt-0.5 font-medium">{status.label}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-[var(--color-muted)]">Last seen</dt>
              <dd className="mt-0.5 font-medium">{device.last_seen_at ? <LocalTime iso={device.last_seen_at} /> : "Not yet"}</dd>
            </div>
          </dl>

          {hasIssue && !reporting && (
            <p className="rounded-xl bg-[var(--color-warning-soft)] p-3 text-sm text-[var(--color-warning-ink)]">
              <Sentences>You told us about a problem with this device. Your administrator will look at it.</Sentences>
            </p>
          )}
          {!revoked && reporting && <ReportIssueForm deviceId={device.id} onClose={() => setReporting(false)} />}
          {deleting && <DeleteDeviceForm deviceId={device.id} onClose={() => setDeleting(false)} />}
          {revoked && !deleting && (
            <div>
              <Button type="button" size="sm" variant="outline-danger" onClick={() => setDeleting(true)}>
                Delete
              </Button>
            </div>
          )}
          {!revoked && !reporting && !deleting && (
            <div>
              {confirming ? (
                <form
                  action={formAction}
                  className="flex flex-col gap-3 rounded-xl bg-[var(--color-danger-soft)] p-3"
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && !pending) setConfirming(false);
                  }}
                >
                  <input type="hidden" name="deviceId" value={device.id} />
                  <p className="printio-text text-sm text-[var(--color-danger-ink)]">
                    <Sentences>Turn off this device? Its printer code will stop working and it can no longer print.</Sentences>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" variant="danger" autoFocus pending={pending} pendingLabel="Turning off...">
                      Yes, turn off
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
                      Keep it
                    </Button>
                  </div>
                  <FormError message={state.error} />
                </form>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => setReporting(true)}>
                    I&apos;m having trouble
                  </Button>
                  <Button type="button" size="sm" variant="outline-danger" onClick={() => setConfirming(true)}>
                    Turn off
                  </Button>
                  <Button type="button" size="sm" variant="outline-danger" onClick={() => setDeleting(true)}>
                    Delete
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </Collapsible>
      {status.key === "created" && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-1.5">
          <p className="text-[13px] text-[var(--color-muted)]">Didn&apos;t finish?</p>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onStartOver} aria-label={`Start over: ${device.name}`}>
            Start over
          </Button>
        </div>
      )}
    </li>
  );
}

/** Inline confirm for a permanent delete. Escape cancels; the row disappears when the page data refreshes. */
function DeleteDeviceForm({ deviceId, onClose }: { deviceId: string; onClose: () => void }) {
  const [state, formAction, pending] = useActionState(deleteDeviceAction, deleteInitial);
  return (
    <form
      action={formAction}
      aria-busy={pending}
      className="flex flex-col gap-3 rounded-xl bg-[var(--color-danger-soft)] p-3"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) onClose();
      }}
    >
      <input type="hidden" name="deviceId" value={deviceId} />
      <p className="printio-text text-sm text-[var(--color-danger-ink)]">
        <Sentences>Delete this device? Its printer code stops working. Your print history stays.</Sentences>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="danger" autoFocus pending={pending} pendingLabel="Deleting...">
          Yes, delete
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onClose}>
          Keep it
        </Button>
      </div>
      <FormError message={state.error} />
    </form>
  );
}

/** Pick what went wrong, add an optional note. On success shows a plain confirmation until closed. */
function ReportIssueForm({ deviceId, onClose }: { deviceId: string; onClose: () => void }) {
  const [state, formAction, pending] = useActionState(reportIssueAction, reportInitial);
  const doneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.reportedId) doneRef.current?.focus();
  }, [state.reportedId]);

  if (state.reportedId) {
    return (
      <div className="flex flex-col gap-2">
        <div ref={doneRef} tabIndex={-1} className="outline-none">
          <FormSuccess message="Thanks, we got it. Your administrator will take a look." />
        </div>
        <div>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  const fieldId = `issue-${deviceId}`;
  return (
    <form
      action={formAction}
      aria-busy={pending}
      className="flex flex-col gap-4"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) onClose();
      }}
    >
      <input type="hidden" name="deviceId" value={deviceId} />
      <fieldset disabled={pending} className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">What went wrong?</legend>
        {ISSUE_KINDS.map((k, i) => (
          <label key={k} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <input type="radio" name="kind" value={k} autoFocus={i === 0} className="h-5 w-5 accent-[var(--color-primary)]" />
            <span>{issueKindLabel(k)}</span>
          </label>
        ))}
        <FieldError message={state.fieldErrors?.kind} />
      </fieldset>
      <div>
        <FieldLabel htmlFor={fieldId} hint="(optional)">
          Anything else we should know?
        </FieldLabel>
        <Textarea id={fieldId} name="note" rows={3} maxLength={MAX_ISSUE_NOTE} disabled={pending} className="font-sans" invalid={!!state.fieldErrors?.note} />
        <FieldError message={state.fieldErrors?.note} />
      </div>
      {!state.fieldErrors && <FormError message={state.error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" pending={pending} pendingLabel="Sending...">
          Send
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
