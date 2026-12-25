/** The school's record, newest first, with identical lines in a row (the same page opened again) folded into one. */
export interface HistoryEvent {
  id: string;
  who: string;
  what: string;
  at: string;
}
export interface HistoryLine extends HistoryEvent {
  times: number;
}

export function foldHistory(events: HistoryEvent[]): HistoryLine[] {
  const lines: HistoryLine[] = [];
  for (const e of events) {
    const last = lines.at(-1);
    if (last && last.who === e.who && last.what === e.what) last.times += 1;
    else lines.push({ ...e, times: 1 });
  }
  return lines;
}
