"use client";

import { useRef, type KeyboardEvent } from "react";
import { CalendarDays } from "lucide-react";
import { shiftIso } from "@printio/shared/library/daily/dates";
import { dayAndMonth, MAX_BOOKLET_DAYS, weekday } from "@/lib/library/daily/studies";
import { hebrewDate } from "@/lib/library/daily/titles-he";
import { ArrowButton, CARD_CLASS } from "./parts";

/** The Hebrew date, or nothing on a device whose browser has no Hebrew calendar. */
function hebrew(iso: string): string {
  try {
    return hebrewDate(iso);
  } catch {
    return "";
  }
}

const fullDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** One big readable day between two arrows; tapping it opens the calendar. */
export function DayPicker({ date, today, several, onChange }: { date: string | null; today: string | null; several: boolean; onChange: (iso: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const relative = !date || !today ? null : date === today ? "Today" : date === shiftIso(today, 1) ? "Tomorrow" : null;
  const title = date ? (relative ?? weekday(date)) : "Loading...";

  function openCalendar() {
    const el = input.current;
    if (!el) return;
    try {
      el.showPicker();
    } catch {
      el.focus();
      el.click();
    }
  }

  return (
    <div className={`${CARD_CLASS} p-2`}>
      <div className="flex items-center gap-1">
        <ArrowButton back label="Previous day" disabled={!date} onClick={() => date && onChange(shiftIso(date, -1))} />
        <div className="relative min-w-0 flex-1">
          <button type="button" disabled={!date} onClick={openCalendar} className="w-full rounded-[var(--radius-control)] px-1 py-1 text-center hover:bg-[var(--color-surface-2)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]">
            <span className="flex items-center justify-center gap-2 text-2xl font-semibold leading-8">
              {title}
              <CalendarDays className="h-4 w-4 shrink-0 text-[var(--color-muted)]" aria-hidden="true" />
            </span>
            {date && <span className="block text-sm text-[var(--color-text-2)]">{relative ? dayAndMonth(date) : fullDate(date)}</span>}
            {date && (
              <span dir="rtl" className="block text-sm text-[var(--color-muted)]">
                {hebrew(date)}
              </span>
            )}
            <span className="sr-only">Choose a day</span>
          </button>
          <input ref={input} type="date" tabIndex={-1} aria-label={several ? "First day" : "Day"} value={date ?? ""} onChange={(e) => e.target.value && onChange(e.target.value)} className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0" />
        </div>
        <ArrowButton back={false} label="Next day" disabled={!date} onClick={() => date && onChange(shiftIso(date, 1))} />
      </div>
      {date && today && date !== today && (
        <div className="text-center">
          <button type="button" onClick={() => onChange(today)} className="min-h-11 rounded-[var(--radius-control)] px-4 text-sm font-medium text-[var(--color-primary)] focus-visible:outline-none focus-visible:shadow-[var(--ring)]">
            Today
          </button>
        </div>
      )}
    </div>
  );
}

/** One to seven days in one booklet. */
export function DaysRow({ date, days, onChange }: { date: string | null; days: number; onChange: (days: number) => void }) {
  const choices = Array.from({ length: MAX_BOOKLET_DAYS }, (_, i) => i + 1);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = ((days - 1 + by + MAX_BOOKLET_DAYS) % MAX_BOOKLET_DAYS) + 1;
    onChange(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-days="${next}"]`)?.focus();
  }

  return (
    <div>
      <p id="daily-days" className="mb-1.5 text-sm font-medium">
        How many days
      </p>
      <div role="radiogroup" aria-labelledby="daily-days" onKeyDown={onKeyDown} className="grid grid-cols-7 gap-1 rounded-xl bg-[var(--color-border)]/50 p-1">
        {choices.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            data-days={n}
            aria-checked={n === days}
            aria-label={n === 1 ? "1 day" : `${n} days`}
            tabIndex={n === days ? 0 : -1}
            onClick={() => onChange(n)}
            className={`min-h-11 rounded-lg text-sm font-medium focus-visible:outline-none focus-visible:shadow-[var(--ring)] ${
              n === days ? "bg-[var(--color-surface)] shadow-sm ring-1 ring-[var(--color-border)]" : "text-[var(--color-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            {n}
          </button>
        ))}
      </div>
      {days > 1 && date && (
        <p className="mt-1.5 text-[13px] text-[var(--color-muted)]">
          Until {dayAndMonth(shiftIso(date, days - 1))} ({days} days)
        </p>
      )}
    </div>
  );
}
