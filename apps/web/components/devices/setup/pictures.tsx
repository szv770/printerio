/** Small drawings of the real setup screens, with the spot to tap ringed. HTML only (no image files), in the theme's
 *  colours. Hidden from screen readers: the step text next to each says the same thing. */
import type { CSSProperties, ReactNode } from "react";
import { ChevronRight, EllipsisVertical, Minus, Search, Square, X } from "lucide-react";
import { codeFor, shortCode, type PictureId } from "@/lib/devices/setup-guide";

function Spot({ tag, children, className = "", round = "rounded-lg" }: { tag: string; children: ReactNode; className?: string; round?: string }) {
  return (
    <div className={`relative ${tag ? "mt-6" : ""} ${round} outline-[3px] outline-offset-2 outline-[var(--color-primary)] outline-solid ${className}`}>
      <span data-tag className="absolute right-0 bottom-full z-10 mb-0.5 rounded-md bg-[var(--color-primary)] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-[var(--color-primary-fg)]">
        {tag}
      </span>
      {children}
    </div>
  );
}

const box = "rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]";
const Row = ({ children, faded = false, end }: { children: ReactNode; faded?: boolean; end?: ReactNode }) => (
  <div data-control className={`${box} flex min-h-11 items-center justify-between gap-2 px-3 py-2 ${faded ? "text-[var(--color-faint)]" : ""}`}>
    <span className="min-w-0 flex-1">{children}</span>
    {end}
  </div>
);
const Btn = ({ children }: { children: ReactNode }) => (
  <span data-control className="block rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-1 font-semibold whitespace-nowrap">{children}</span>
);
const Box = ({ children, strong = false }: { children: ReactNode; strong?: boolean }) => (
  <div data-control className={`flex min-h-9 items-center justify-between gap-2 overflow-hidden rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 whitespace-nowrap ${strong ? "font-semibold" : ""}`}>
    {children}
  </div>
);
const Title = ({ children }: { children: ReactNode }) => <p className="text-base font-semibold">{children}</p>;

/** A computer window with its title bar. */
function Window({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-2)] shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between px-3 pt-2 text-xs text-[var(--color-muted)]">
        <span>{title}</span>
        <span className="flex gap-2">
          <Minus className="h-3 w-3" />
          <Square className="h-3 w-3" />
          <X className="h-3 w-3" />
        </span>
      </div>
      <div className="flex flex-col gap-2 p-3">{children}</div>
    </div>
  );
}

/** The "Add Printer" window stays light even when Windows is dark, so it uses fixed light colours. */
const LIGHT = {
  "--color-surface": "#ffffff",
  "--color-border-strong": "#b5b5b5",
  "--color-primary": "#0a64d8",
  "--color-primary-fg": "#ffffff",
} as CSSProperties;

function Dialog({ heading, footer, children }: { heading: string; footer: ReactNode; children: ReactNode }) {
  return (
    <div style={LIGHT} className="overflow-hidden rounded-xl border border-[#b5b5b5] bg-white text-[#1a1a1a] shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between px-3 pt-2 text-xs text-[#5c5c5c]">
        <span>Add Printer</span>
        <X className="h-3 w-3" />
      </div>
      <div className="flex flex-col gap-1.5 p-3">
        <p className="text-[15px] text-[#003399]">{heading}</p>
        {children}
      </div>
      <div className="flex justify-end gap-2 bg-[#f0f0f0] px-3 py-2">{footer}</div>
    </div>
  );
}

const Buttons = ({ spot }: { spot: string }) => (
  <>
    <Spot tag={spot} className="!mt-3">
      <Btn>Next</Btn>
    </Spot>
    <span className="mt-3">
      <Btn>Cancel</Btn>
    </span>
  </>
);

/** The top of a phone screen. */
function Phone({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-72 rounded-[1.75rem] border-[6px] border-[var(--color-border-strong)] bg-[var(--color-surface-2)] px-3 pt-2 pb-4">
      <div className="mx-auto mb-3 h-1 w-14 rounded-full bg-[var(--color-border-strong)]" />
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  );
}

/** An iPhone pop-up with its choices. */
function Alert({ text, choices, spot, tag }: { text: string; choices: string[]; spot: string; tag: string }) {
  return (
    <div className={`${box} p-3 text-center`}>
      <p className="[text-wrap:balance]">{text}</p>
      <div className="mt-7 flex justify-center gap-3">
        {choices.map((c) =>
          c === spot ? (
            <Spot key={c} tag={tag} className="!mt-0" round="rounded-full">
              <span className="block rounded-full bg-[var(--color-primary-soft)] px-5 py-1.5 font-semibold text-[var(--color-primary)]">{c}</span>
            </Spot>
          ) : (
            <span key={c} className="rounded-full bg-[var(--color-surface-2)] px-5 py-1.5">{c}</span>
          ),
        )}
      </div>
    </div>
  );
}

function Radio({ on = false, children }: { on?: boolean; children: ReactNode }) {
  return (
    <div className={`flex items-center gap-2 px-2 py-1.5 ${on ? "font-semibold" : "text-[#8a8a8a]"}`}>
      <span className={`h-3.5 w-3.5 shrink-0 rounded-full ${on ? "border-4 border-[var(--color-primary)]" : "border border-[#b5b5b5]"}`} />
      <span>{children}</span>
    </div>
  );
}

function drawing(id: PictureId, hostname: string): ReactNode {
  switch (id) {
    case "win-add-device":
      return (
        <Window title="Settings">
          <Title>Bluetooth &amp; devices &gt; Printers &amp; scanners</Title>
          <div className="pt-3">
            <Row end={<Spot tag="Click here" className="!mt-0"><Btn>Add device</Btn></Spot>}>Add a printer or scanner</Row>
          </div>
          <Row faded>Microsoft Print to PDF</Row>
        </Window>
      );
    case "win-add-manually":
      return (
        <Window title="Settings">
          <Title>Bluetooth &amp; devices &gt; Printers &amp; scanners</Title>
          <Row end={<Btn>Refresh</Btn>}>Add a printer or scanner</Row>
          {/* The list Windows finds nearby: none of these is the one. */}
          {["Hallway printer", "Room 4 printer"].map((n) => (
            <Row key={n} faded end={<span className="opacity-50"><Btn>Add device</Btn></span>}>{n}</Row>
          ))}
          <div className="pt-4">
            <Row end={<Spot tag="Click here" className="!mt-0"><Btn>Add manually</Btn></Spot>}>The printer that I want isn&apos;t listed</Row>
          </div>
        </Window>
      );
    case "win-ip-option":
      return (
        <Dialog heading="Find a printer by other options" footer={<Buttons spot="2. Then Next" />}>
          <Radio>My printer is a little older. Help me find it.</Radio>
          <Radio>Select a shared printer by name</Radio>
          <div className="flex gap-2 pl-7 text-[#9a9a9a]">
            <span data-control className="min-h-6 flex-1 rounded-sm border border-[#cccccc] bg-[#f0f0f0]" />
            <span data-control className="rounded-sm border border-[#cccccc] px-2">Browse...</span>
          </div>
          <Spot tag="1. Choose this">
            <Radio on>Add a printer using an IP address or hostname</Radio>
          </Spot>
          <Radio>Add a Bluetooth, wireless or network discoverable printer</Radio>
          <Radio>Add a local printer or network printer with manual settings</Radio>
        </Dialog>
      );
    case "win-device-type":
      return (
        <Dialog heading="Type a printer hostname or IP address" footer={<Buttons spot="3. Next" />}>
          <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-6 pt-6">
            <span>Device type:</span>
            <Spot tag="1. Choose IPP Device" className="!mt-0">
              <Box strong>
                IPP Device <span>▾</span>
              </Box>
            </Spot>
            <span>Hostname or IP address:</span>
            <Spot tag="2. Paste the link" className="!mt-0">
              <Box>{shortCode(codeFor("windows", hostname), 24)}</Box>
            </Spot>
          </div>
          <p className="pt-4 text-[11px] leading-4 text-[#5c5c5c]">
            Autodetect detects WSD and TCP/IP printers. To search for an IPP printer, IPP must be selected from the drop down menu.
          </p>
        </Dialog>
      );
    case "cros-search":
      return (
        <Window title="Settings">
          <Spot tag="Type this" round="rounded-full">
            <div data-control className="flex min-h-10 items-center gap-2 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 font-semibold">
              <Search className="h-3.5 w-3.5 text-[var(--color-muted)]" /> printers
            </div>
          </Spot>
          <Row end={<ChevronRight className="h-4 w-4" />}>Printers</Row>
        </Window>
      );
    case "cros-add":
      return (
        <Window title="Settings">
          <Title>Printers</Title>
          <div className="pt-3">
            <Row end={<Spot tag="Click here" className="!mt-0"><Btn>+ Add</Btn></Spot>}>Add printer</Row>
          </div>
          <Row faded>No printers saved</Row>
        </Window>
      );
    case "cros-form":
      return (
        <Window title="Add a printer manually">
          <p>Name</p>
          <Box>Printio</Box>
          <p>Address</p>
          <Box>{`${shortCode(hostname)}:443`}</Box>
          <p>Protocol</p>
          {/* The list drawn open: it starts on IPP, and IPPS is the one to pick. */}
          <div className="rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-1">
            <div className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-[var(--color-muted)]">
              <span>Internet Printing Protocol (IPP)</span>
              <span className="text-[11px] whitespace-nowrap">starts here</span>
            </div>
            <Spot tag="Pick this: IPPS" className="!mt-5">
              <div className="rounded bg-[var(--color-primary-soft)] px-2 py-2 text-sm font-bold text-[var(--color-primary)]">Internet Printing Protocol (IPPS)</div>
            </Spot>
            <div className="mt-1 px-2 py-1.5 text-[var(--color-faint)]">Internet Printing Protocol (HTTP)</div>
            <div className="px-2 py-1.5 text-[var(--color-faint)]">Internet Printing Protocol (HTTPS)</div>
          </div>
          <p className="pt-1">Queue</p>
          <Box>ipp/print</Box>
          <div className="flex justify-end gap-2 pt-2">
            <Btn>Cancel</Btn>
            <span className="rounded-md bg-[var(--color-primary)] px-4 py-1 font-semibold text-[var(--color-primary-fg)]">Add</span>
          </div>
        </Window>
      );
    case "android-search":
      return (
        <Phone>
          <Spot tag="Type this" round="rounded-full">
            <div data-control className="flex min-h-10 items-center gap-2 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 font-semibold">
              <Search className="h-3.5 w-3.5 text-[var(--color-muted)]" /> Printing
            </div>
          </Spot>
          <Row end={<ChevronRight className="h-4 w-4" />}>Printing</Row>
        </Phone>
      );
    case "android-service":
      return (
        <Phone>
          <Title>Printing</Title>
          <Spot tag="Tap this">
            <Row end={<ChevronRight className="h-4 w-4" />}>Default Print Service</Row>
          </Spot>
        </Phone>
      );
    case "android-menu":
      return (
        <Phone>
          <div className="flex items-center justify-between">
            <Title>Default Print Service</Title>
            <Spot tag="1. Tap" className="!mt-0" round="rounded-full">
              <EllipsisVertical className="h-5 w-5" />
            </Spot>
          </div>
          <div className="ml-auto w-40 pt-3">
            <Spot tag="2. Then this">
              <Row>Add printer</Row>
            </Spot>
          </div>
        </Phone>
      );
    case "android-add":
      return (
        <Phone>
          <Title>Add printer</Title>
          <Row>
            <span className="font-semibold text-[var(--color-primary)]">Add printer by IP address</span>
          </Row>
          <div className={`${box} flex flex-col gap-2 p-3`}>
            <p>Hostname or IP address</p>
            <Spot tag="Paste here">
              <Box>{shortCode(hostname, 20)}</Box>
            </Spot>
            <div className="ml-auto pt-5">
              <Spot tag="Then tap" className="!mt-0">
                <Btn>Add</Btn>
              </Spot>
            </div>
          </div>
        </Phone>
      );
    case "ios-allow":
      return (
        <Phone>
          <Alert text="This website is trying to download a configuration profile. Do you want to allow this?" choices={["Ignore", "Allow"]} spot="Allow" tag="Tap Allow" />
        </Phone>
      );
    case "ios-close":
      return (
        <Phone>
          <Alert text="Profile Downloaded. Review the profile in Settings if you want to install it." choices={["Close"]} spot="Close" tag="Tap Close" />
        </Phone>
      );
    case "ios-settings":
      return (
        <Phone>
          <Title>Settings</Title>
          <Row faded>Apple Account</Row>
          <Spot tag="Tap this">
            <Row end={<ChevronRight className="h-4 w-4" />}>Profile Downloaded</Row>
          </Spot>
          <Row faded>Airplane Mode</Row>
        </Phone>
      );
    case "ios-install":
      return (
        <Phone>
          <div className="flex items-center justify-between">
            <span className="text-[var(--color-primary)]">Cancel</span>
            <span className="font-semibold">Install Profile</span>
            <Spot tag="Tap Install" className="!mt-0">
              <span className="block px-1 font-semibold text-[var(--color-primary)]">Install</span>
            </Spot>
          </div>
          <div className="pt-2">
            <Row end={<span className="text-[var(--color-danger)]">Not Signed</span>}>Printio</Row>
          </div>
        </Phone>
      );
    case "ios-confirm":
      return (
        <Phone>
          <Title>Warning</Title>
          <Row faded>Unsigned Profile</Row>
          <div className="pt-2">
            <Spot tag="Tap Install">
              <Row>
                <span className="block text-center font-semibold text-[var(--color-danger)]">Install</span>
              </Row>
            </Spot>
          </div>
        </Phone>
      );
  }
}

export function Picture({ id, hostname }: { id: PictureId; hostname: string }) {
  return (
    <div aria-hidden="true" data-picture={id} dir="ltr" className="min-w-0 text-[13px] leading-5 select-none">
      {drawing(id, hostname)}
    </div>
  );
}
