import { PrinterStatusPill } from "@/components/home/PrinterStatusPill";
import { homePrinterStatus, type HomePrinterRow } from "@/lib/printers/home-status";

/** The member home printer-status pill in each state (dev preview only): the same helper and component as the real page. */

const NOW = new Date("2026-12-08T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const SUPPLIES = {
  trays: [
    { key: "1", printerName: "Cassette 1", level: "ok", percent: 70, mediaName: "Letter" },
    { key: "2", printerName: "Cassette 2", level: "empty", percent: 0, mediaName: "Ledger" },
    { key: "3", printerName: "Cassette 3", level: "low", percent: 10, mediaName: "Letter" },
    { key: "5", printerName: "MP Tray", level: "unknown", percent: null, mediaName: null },
  ],
  supplies: [{ key: "1", name: "Black Toner", level: "low", percent: 8 }],
};
const base: HomePrinterRow = { status: "online", status_detail: null, status_code: 10001, last_status_at: ago(1), supplies: null, supplies_at: null, tray_labels: {} };

const STATES: Array<{ title: string; row: HomePrinterRow; admin: boolean }> = [
  { title: "Ready", row: base, admin: false },
  { title: "Ready, a tray running low (member)", row: { ...base, supplies: { ...SUPPLIES, trays: [SUPPLIES.trays[2]] }, supplies_at: ago(1), tray_labels: { "3": "Letter" } }, admin: false },
  { title: "A tray is empty (member)", row: { ...base, supplies: SUPPLIES, supplies_at: ago(1), tray_labels: { "2": "Ledger (11x17)" } }, admin: false },
  { title: "A tray is empty (admin: toner + tray list)", row: { ...base, supplies: SUPPLIES, supplies_at: ago(1), tray_labels: { "2": "Ledger (11x17)" } }, admin: true },
  { title: "Printer error", row: { ...base, status: "error", status_detail: "Add paper in cassette 2", status_code: 41212 }, admin: false },
  { title: "Offline", row: { ...base, status: "offline", status_detail: "Printio cannot reach the printer" }, admin: false },
  { title: "Not known (no recent report)", row: { ...base, last_status_at: ago(30) }, admin: false },
];

export function PrinterStatusPreview() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      {STATES.map((s) => (
        <section key={s.title}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-faint)]">{s.title}</p>
          <PrinterStatusPill status={homePrinterStatus(s.row, NOW, s.admin)} printerName="Main office Kyocera" />
        </section>
      ))}
    </main>
  );
}
