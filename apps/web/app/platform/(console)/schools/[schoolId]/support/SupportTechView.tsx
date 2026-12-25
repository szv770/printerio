import { LocalTime } from "@/app/(dashboard)/jobs/LocalTime";
import { ButtonLink, Card, Checkbox, Collapsible, Field, Input, Select } from "@/components/ui";
import { STAMP_SHOW_OPTIONS, STAMP_STRENGTH_OPTIONS } from "@/lib/jobs/user-code";
import { MAX_UPLOAD_LIMIT_MB } from "@/lib/pdf/client-precheck";
import { POLL_PRESETS } from "@/lib/poll-interval";
import type { SupportPrinter, SupportQueue, SupportServer, SupportTech } from "@/lib/platform/support-data";
import { PRINTER_PROFILE_ICON_KEYS, PRINTER_PROFILE_ICON_LABELS } from "@/lib/printer-profile-icons";
import { routes } from "@/lib/routes";
import {
  addPrinterAction,
  addQueueAction,
  deleteQueueAction,
  editPrinterAction,
  editQueueAction,
  helpButtonAction,
  pauseServerAction,
  renameServerAction,
  restartQueueAction,
  saveSettingAction,
  serverSpeedAction,
  testPageAction,
  trayNamesAction,
} from "./actions";
import { SupportForm } from "./SupportForm";

/** What an open grant shows. At "Look only" the same facts, with no forms at all. */
export function SupportTechView({ schoolId, tech, canFix }: { schoolId: string; tech: SupportTech; canFix: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {canFix && <HelpButtons schoolId={schoolId} tech={tech} />}
      <Results schoolId={schoolId} tech={tech} />

      <Collapsible id="servers" title="Print servers" summary={`${tech.servers.length} set up`}>
        <ul className="flex flex-col gap-5">
          {tech.servers.map((s) => (
            <li key={s.id}>
              <ServerDetails schoolId={schoolId} server={s} canFix={canFix} />
            </li>
          ))}
        </ul>
        {tech.servers.length === 0 && <p className="text-sm text-[var(--color-muted)]">None set up yet.</p>}
      </Collapsible>

      <Collapsible id="printers" title="Printers and print options" summary={`${count(tech.printers.length, "printer")}, ${count(tech.queues.length, "print option")}`}>
        <ul className="flex flex-col gap-6">
          {tech.printers.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 border-b border-[var(--color-border)] pb-5 last:border-0 last:pb-0">
              <PrinterDetails schoolId={schoolId} printer={p} queues={tech.queues.filter((q) => q.printerId === p.id)} servers={tech.servers} canFix={canFix} />
            </li>
          ))}
        </ul>
        {tech.printers.length === 0 && <p className="text-sm text-[var(--color-muted)]">None set up yet.</p>}
        {canFix && (
          <details className="mt-5">
            <summary className="cursor-pointer py-1 text-sm font-medium text-[var(--color-primary)]">Add a printer</summary>
            <SupportForm action={addPrinterAction.bind(null, schoolId)} submit="Add printer" className="mt-3">
              <PrinterFields prefix="new" />
            </SupportForm>
          </details>
        )}
      </Collapsible>

      <Settings schoolId={schoolId} tech={tech} canFix={canFix} />
    </div>
  );
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const Fact = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div>
    <dt className="text-xs text-[var(--color-muted)]">{label}</dt>
    <dd className="break-words">{value}</dd>
  </div>
);

function HelpButtons({ schoolId, tech }: { schoolId: string; tech: SupportTech }) {
  const action = helpButtonAction.bind(null, schoolId);
  return (
    <Card>
      <h3 className="font-semibold">Help buttons</h3>
      <p className="mb-3 text-sm text-[var(--color-muted)]">Each press is written in the school&apos;s record.</p>
      {tech.servers.filter((s) => !s.disabled).length === 0 && <p className="text-sm">No print server to send to.</p>}
      <ul className="flex flex-col gap-5">
        {tech.servers
          .filter((s) => !s.disabled)
          .map((s) => {
            const button = (key: string, submit: string, confirm?: string) => (
              <SupportForm key={key} action={action} submit={submit} confirm={confirm} hidden={{ button: key, agentId: s.id }} />
            );
            const queues = tech.queues.filter((q) => q.agentId === s.id);
            return (
              <li key={s.id}>
                <h4 className="text-sm font-semibold">
                  {s.name} <span className="font-normal text-[var(--color-muted)]">{s.online ? "online" : "offline, buttons wait until it is back"}</span>
                </h4>
                <div className="mt-2 flex flex-wrap items-start gap-2">
                  {button("refresh", "Refresh printer status")}
                  {button("logs", "Get logs")}
                  {button("update", "Check for updates")}
                  {button("program", "Restart print server program", "Printing stops for about a minute while it restarts.")}
                  {button("cleanup", "Clear temporary files", "This removes the print server's temporary files and can interrupt a job being prepared.")}
                </div>
                {queues.map((q) => (
                  <div key={q.id} className="mt-3">
                    <p className="text-sm">{q.label}</p>
                    <div className="mt-1 flex flex-wrap items-start gap-2">
                      <SupportForm action={testPageAction.bind(null, schoolId)} submit="Print a test page" hidden={{ printerProfileId: q.id }} />
                      <SupportForm
                        action={restartQueueAction.bind(null, schoolId)}
                        submit="Restart print queue"
                        confirm="Printing on this queue pauses while it restarts."
                        hidden={{ printerProfileId: q.id }}
                      />
                    </div>
                  </div>
                ))}
              </li>
            );
          })}
      </ul>
    </Card>
  );
}

function Results({ schoolId, tech }: { schoolId: string; tech: SupportTech }) {
  return (
    <Collapsible id="results" title="Results and logs" summary={tech.commands[0] ? `${tech.commands[0].what}: ${tech.commands[0].outcome}` : "Nothing sent yet"} defaultOpen>
      <ul className="divide-y divide-[var(--color-border)]">
        {tech.commands.map((c) => (
          <li key={c.id} className="py-2 text-sm first:pt-0">
            <p>
              {c.what} <span className="text-[var(--color-muted)]">on {c.server}</span>
            </p>
            <p className="text-xs text-[var(--color-muted)]">
              <LocalTime iso={c.at} /> - {c.outcome}
            </p>
          </li>
        ))}
      </ul>
      {tech.commands.length === 0 && <p className="text-sm text-[var(--color-muted)]">No buttons pressed yet.</p>}
      <div className="mt-3">
        <ButtonLink href={routes.platformSchool(schoolId)} prefetch={false} size="sm" variant="secondary">
          Check again
        </ButtonLink>
      </div>
      {tech.logs.map((log) => (
        <div key={log.server} className="mt-4">
          <h4 className="text-sm font-semibold">
            Logs of {log.server}, <LocalTime iso={log.at} />
          </h4>
          {log.files.map((f) => (
            <details key={f.name} className="mt-1">
              <summary className="cursor-pointer py-1 text-sm">{f.name}</summary>
              <pre className="max-h-80 overflow-auto rounded-[var(--radius-control)] border border-[var(--color-border)] p-2 text-xs">{f.lines.join("\n")}</pre>
            </details>
          ))}
        </div>
      ))}
    </Collapsible>
  );
}

function ServerDetails({ schoolId, server: s, canFix }: { schoolId: string; server: SupportServer; canFix: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="break-words font-medium">{s.name}</h3>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <Fact label="State" value={s.disabled ? "Turned off" : !s.online ? "Offline" : s.paused ? "Paused" : "Online"} />
        <Fact label="Version" value={s.version ?? "Not known"} />
        <Fact label="Asks for work" value={s.pollSeconds ? `Every ${s.pollSeconds} seconds` : "Its own setting"} />
        <Fact label="Last seen" value={s.lastSeenAt ? <LocalTime iso={s.lastSeenAt} /> : "Never"} />
        <div className="col-span-2">
          <Fact label="Windows print queues it sees" value={s.queues.join(", ") || "None reported"} />
        </div>
      </dl>
      {canFix && (
        <div className="grid gap-3 sm:grid-cols-2">
          <SupportForm action={renameServerAction.bind(null, schoolId)} submit="Save name" hidden={{ agentId: s.id }}>
            <Field label="Name" htmlFor={`name-${s.id}`}>
              <Input id={`name-${s.id}`} name="name" defaultValue={s.name} required />
            </Field>
          </SupportForm>
          <SupportForm action={serverSpeedAction.bind(null, schoolId)} submit="Save how often" hidden={{ agentId: s.id }}>
            <Field label="How often it asks for work" htmlFor={`poll-${s.id}`}>
              <Select id={`poll-${s.id}`} name="seconds" defaultValue={s.pollSeconds?.toString() ?? "default"}>
                <option value="default">Its own setting</option>
                {POLL_PRESETS.map((p) => (
                  <option key={p.seconds} value={p.seconds}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
          </SupportForm>
          {!s.disabled && (
            <SupportForm
              action={pauseServerAction.bind(null, schoolId)}
              submit={s.paused ? "Resume printing" : "Pause printing"}
              confirm={s.paused ? undefined : "Nothing prints from this print server until it is resumed."}
              hidden={{ agentId: s.id, paused: s.paused ? "no" : "yes" }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function PrinterFields({ prefix, printer }: { prefix: string; printer?: SupportPrinter }) {
  const fields = [
    ["name", "Name", printer?.name],
    ["vendor", "Make", printer?.vendor],
    ["model", "Model", printer?.model],
    ["location", "Where it is", printer?.location],
  ] as const;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fields.map(([name, label, value]) => (
        <Field key={name} label={label} htmlFor={`${prefix}-${name}`}>
          <Input id={`${prefix}-${name}`} name={name} defaultValue={value ?? ""} required={name === "name"} />
        </Field>
      ))}
    </div>
  );
}

function PrinterDetails({
  schoolId,
  printer: p,
  queues,
  servers,
  canFix,
}: {
  schoolId: string;
  printer: SupportPrinter;
  queues: SupportQueue[];
  servers: SupportServer[];
  canFix: boolean;
}) {
  return (
    <>
      <div>
        <h3 className="break-words font-medium">{p.name}</h3>
        <p className="text-sm text-[var(--color-muted)]">{[p.vendor, p.model, p.location].filter(Boolean).join(", ") || "No details"}</p>
        {p.trays.length > 0 && <p className="mt-1 text-sm">Trays: {p.trays.map((t) => t.label || t.printerName).join(", ")}</p>}
      </div>
      {canFix && (
        <>
          <details>
            <summary className="cursor-pointer py-1 text-sm font-medium text-[var(--color-primary)]">Edit printer and tray names</summary>
            <SupportForm action={editPrinterAction.bind(null, schoolId)} submit="Save printer" hidden={{ printerId: p.id }} className="mt-3">
              <PrinterFields prefix={p.id} printer={p} />
            </SupportForm>
            {p.trays.length > 0 && (
              <SupportForm action={trayNamesAction.bind(null, schoolId)} submit="Save tray names" hidden={{ printerId: p.id }} className="mt-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {p.trays.map((t) => (
                    <Field key={t.key} label={t.printerName} htmlFor={`${p.id}-tray-${t.key}`}>
                      <Input id={`${p.id}-tray-${t.key}`} name={`tray_${t.key}`} defaultValue={t.label} maxLength={40} />
                    </Field>
                  ))}
                </div>
              </SupportForm>
            )}
          </details>
        </>
      )}
      <ul className="flex flex-col gap-2">
        {queues.map((q) => (
          <li key={q.id} className="rounded-[var(--radius-control)] border border-[var(--color-border)] p-3 text-sm">
            <p className="font-medium">
              {q.label}
              {q.isDefault && <span className="font-normal text-[var(--color-muted)]"> (usual choice)</span>}
            </p>
            <p className="break-words text-xs text-[var(--color-muted)]">
              {q.outputMode === "raw" ? `Sent straight to ${q.rawHost}:${q.rawPort ?? 9100}` : `Windows queue ${q.windowsQueueName || "not set"}`}. Paper: {q.paperSizes}.{" "}
              {Object.entries(q.capabilities)
                .filter(([, on]) => on)
                .map(([name]) => name)
                .join(", ")}
            </p>
            {canFix && (
              <>
                <details className="mt-2">
                  <summary className="cursor-pointer py-1 font-medium text-[var(--color-primary)]">Edit</summary>
                  <SupportForm action={editQueueAction.bind(null, schoolId)} submit="Save print option" hidden={{ printerProfileId: q.id }} className="mt-2">
                    <QueueFields prefix={q.id} servers={servers} queue={q} />
                  </SupportForm>
                  <SupportForm
                    action={deleteQueueAction.bind(null, schoolId)}
                    submit="Remove print option"
                    variant="danger"
                    confirm="People can no longer choose it. This cannot be undone."
                    hidden={{ printerProfileId: q.id }}
                    className="mt-3"
                  />
                </details>
              </>
            )}
          </li>
        ))}
      </ul>
      {canFix && servers.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1 text-sm font-medium text-[var(--color-primary)]">Add a print option</summary>
          <SupportForm action={addQueueAction.bind(null, schoolId)} submit="Add print option" hidden={{ printerId: p.id }} className="mt-3">
            <QueueFields prefix={`add-${p.id}`} servers={servers} />
          </SupportForm>
        </details>
      )}
    </>
  );
}

const CAPABILITIES = [
  ["duplex", "Two-sided"],
  ["color", "Colour"],
  ["staple", "Staple"],
  ["booklet", "Booklet"],
  ["punch", "Hole punch"],
] as const;

function QueueFields({ prefix, servers, queue }: { prefix: string; servers: SupportServer[]; queue?: SupportQueue }) {
  const id = (name: string) => `${prefix}-${name}`;
  const text = (name: string, label: string, value: string, help?: string) => (
    <Field label={label} htmlFor={id(name)} help={help}>
      <Input id={id(name)} name={name} defaultValue={value} />
    </Field>
  );
  const queues = [...new Set(servers.flatMap((s) => s.queues))];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Print server" htmlFor={id("agentId")}>
        <Select id={id("agentId")} name="agentId" defaultValue={queue?.agentId ?? servers[0]?.id}>
          {servers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      {text("label", "Name people see", queue?.label ?? "")}
      {text("key", "Short code", queue?.key ?? "", "Small letters, numbers and _ only.")}
      {text("description", "Description", queue?.description ?? "")}
      <Field label="How it prints" htmlFor={id("outputMode")}>
        <Select id={id("outputMode")} name="outputMode" defaultValue={queue?.outputMode ?? "queue"}>
          <option value="queue">Through a Windows print queue</option>
          <option value="raw">Straight to the printer&apos;s address</option>
        </Select>
      </Field>
      <Field label="Windows queue name" htmlFor={id("windowsQueueName")}>
        <Input id={id("windowsQueueName")} name="windowsQueueName" list={id("queues")} defaultValue={queue?.windowsQueueName ?? ""} />
        <datalist id={id("queues")}>
          {queues.map((q) => (
            <option key={q} value={q} />
          ))}
        </datalist>
      </Field>
      {text("rawHost", "Printer address (straight only)", queue?.rawHost ?? "")}
      {text("rawPort", "Port (straight only)", queue?.rawPort?.toString() ?? "")}
      <Field label="Staple corner (straight only)" htmlFor={id("rawStaplePosition")}>
        <Select id={id("rawStaplePosition")} name="rawStaplePosition" defaultValue={queue?.rawStaplePosition || "top-left"}>
          <option value="top-left">Top left</option>
          <option value="top-right">Top right</option>
        </Select>
      </Field>
      {text("paperSizes", "Paper sizes", queue?.paperSizes ?? "letter", "Separate with commas.")}
      <Field label="Picture" htmlFor={id("iconKey")}>
        <Select id={id("iconKey")} name="iconKey" defaultValue={queue?.iconKey ?? ""}>
          <option value="">None</option>
          {PRINTER_PROFILE_ICON_KEYS.map((k) => (
            <option key={k} value={k}>
              {PRINTER_PROFILE_ICON_LABELS[k]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Booklet binding side" htmlFor={id("bookletBindingSide")}>
        <Select id={id("bookletBindingSide")} name="bookletBindingSide" defaultValue={queue?.bookletBindingSide ?? "left"}>
          <option value="left">Left</option>
          <option value="right">Right</option>
        </Select>
      </Field>
      <div className="flex flex-wrap gap-x-5 gap-y-1 sm:col-span-2">
        {CAPABILITIES.map(([name, label]) => (
          <Checkbox key={name} id={id(name)} name={name} label={label} defaultChecked={queue?.capabilities[name] ?? false} />
        ))}
        <Checkbox id={id("isDefault")} name="isDefault" label="Usual choice" defaultChecked={queue?.isDefault ?? false} />
      </div>
    </div>
  );
}

function Settings({ schoolId, tech, canFix }: { schoolId: string; tech: SupportTech; canFix: boolean }) {
  const s = tech.settings;
  if (!s) return null;
  const action = saveSettingAction.bind(null, schoolId);
  const zones = [...new Set([s.timezone, ...Intl.supportedValuesOf("timeZone")])];
  return (
    <Collapsible id="settings" title="Print settings" summary="Booklets, retries, big jobs, file size, time zone, stamp">
      {!canFix ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
          <Fact label="Booklet binding side" value={s.bookletSide === "right" ? "Right" : "Left"} />
          <Fact label="Try failed prints again" value={s.autoRetry ? "Yes" : "No"} />
          <Fact label="Ask before big jobs" value={`Over ${s.bigJobBw} black, ${s.bigJobColor} colour sheets`} />
          <Fact label="Largest file" value={`${s.maxUploadMb} MB`} />
          <Fact label="Time zone" value={s.timezone.replace(/_/g, " ")} />
          <Fact label="Print stamp" value={s.stamp.enabled ? "On" : "Off"} />
        </dl>
      ) : (
        <div className="grid items-start gap-5 sm:grid-cols-2">
          <SupportForm action={action} submit="Save binding side" hidden={{ setting: "booklet" }}>
            <Field label="Booklet binding side" htmlFor="set-booklet">
              <Select id="set-booklet" name="defaultBookletBindingSide" defaultValue={s.bookletSide}>
                <option value="left">Left edge</option>
                <option value="right">Right edge</option>
              </Select>
            </Field>
          </SupportForm>
          <SupportForm action={action} submit="Save retrying" hidden={{ setting: "retry" }}>
            <Checkbox id="set-retry" name="autoRetryFailedPrints" label="Try failed prints again by itself" defaultChecked={s.autoRetry} />
          </SupportForm>
          <SupportForm action={action} submit="Save big-job limits" hidden={{ setting: "bigJobs" }}>
            <Field label="Ask above (black and white sheets)" htmlFor="set-bw">
              <Input id="set-bw" name="bigJobBwSheets" inputMode="numeric" defaultValue={s.bigJobBw} />
            </Field>
            <Field label="Ask above (colour sheets)" htmlFor="set-color">
              <Input id="set-color" name="bigJobColorSheets" inputMode="numeric" defaultValue={s.bigJobColor} />
            </Field>
          </SupportForm>
          <SupportForm action={action} submit="Save file size" hidden={{ setting: "uploadLimit" }}>
            <Field label={`Largest file, MB (up to ${MAX_UPLOAD_LIMIT_MB})`} htmlFor="set-upload">
              <Input id="set-upload" name="maxUploadMb" inputMode="numeric" defaultValue={s.maxUploadMb} />
            </Field>
          </SupportForm>
          <SupportForm action={action} submit="Save time zone" hidden={{ setting: "timezone" }}>
            <Field label="Time zone" htmlFor="set-zone">
              <Select id="set-zone" name="timezone" defaultValue={s.timezone}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </Select>
            </Field>
          </SupportForm>
          <SupportForm action={action} submit="Save stamp" hidden={{ setting: "stamp" }}>
            <Checkbox id="set-stamp" name="stampEnabled" label="Stamp a code on every printout" defaultChecked={s.stamp.enabled} />
            <Field label="What it shows" htmlFor="set-show">
              <Select id="set-show" name="stampShow" defaultValue={s.stamp.show}>
                {STAMP_SHOW_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="How dark" htmlFor="set-strength">
              <Select id="set-strength" name="stampStrength" defaultValue={s.stamp.strength}>
                {STAMP_STRENGTH_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
          </SupportForm>
        </div>
      )}
    </Collapsible>
  );
}
