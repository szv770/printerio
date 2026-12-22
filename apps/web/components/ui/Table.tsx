import type { ReactNode } from "react";

export interface TableColumn<T> {
  header: string;
  cell: (row: T) => ReactNode;
  /** The row's title on a phone (shown large, without a label). One per table. */
  primary?: boolean;
  /** Right-align numbers. */
  align?: "right";
  /** Hide this column in the phone card (still in the table from md up). */
  hideOnPhone?: boolean;
}

/**
 * A data table that never overflows the page. From md up: a real <table> in a
 * card with a quiet header row. On phones: one stacked card per row (the
 * primary column as the title, the others as label / value pairs). Both
 * renderings come from the same column list, so they cannot drift apart.
 */
export function ResponsiveTable<T>({
  columns,
  rows,
  rowKey,
  caption,
  rowClassName,
  expanded,
  phoneFold,
}: {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption: string;
  /** Extra classes for a row / card (e.g. to tint rows that need attention). */
  rowClassName?: (row: T) => string;
  /** Full-width detail shown under a row (table) or at the bottom of its card (phone). Return null for none. */
  expanded?: (row: T) => ReactNode;
  /**
   * Phones only: fold the label / value pairs away behind a one-line summary and a "Change" button, so a long list
   * of editable rows reads as a list. `open` keeps a row unfolded (e.g. it has unsaved edits or an error).
   */
  phoneFold?: { summary: (row: T) => ReactNode; open?: (row: T) => boolean };
}) {
  const primary = (columns.find((c) => c.primary) ?? columns[0]) as TableColumn<T>;
  const phoneFields = (row: T) => (
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-[13px]">
      {columns
        .filter((c) => c !== primary && !c.hideOnPhone)
        .map((c) => (
          <div key={c.header} className="contents">
            <dt className="text-[var(--color-muted)]">{c.header}</dt>
            <dd className="min-w-0 text-right text-[var(--color-text-2)] [overflow-wrap:anywhere]">{c.cell(row)}</dd>
          </div>
        ))}
    </dl>
  );
  return (
    <>
      <div className="hidden overflow-x-auto rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] md:block">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-2)]/60">
              {columns.map((c) => (
                <th
                  key={c.header}
                  scope="col"
                  className={`px-4 py-2.5 text-xs font-medium text-[var(--color-muted)] first:pl-5 last:pr-5 ${
                    c.align === "right" ? "text-right" : "text-left"
                  }`}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {rows.flatMap((row) => {
              const detail = expanded?.(row);
              const tint = rowClassName?.(row) ?? "";
              return [
                <tr key={rowKey(row)} className={`transition-colors hover:bg-[var(--color-surface-2)]/50 ${tint}`}>
                  {columns.map((c) => (
                    <td
                      key={c.header}
                      className={`px-4 py-3 align-middle first:pl-5 last:pr-5 ${c.align === "right" ? "text-right tabular-nums" : ""} ${
                        c === primary ? "font-medium text-[var(--color-text)]" : "text-[var(--color-text-2)]"
                      }`}
                    >
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>,
                ...(detail
                  ? [
                      <tr key={`${rowKey(row)}-detail`} className={tint}>
                        <td colSpan={columns.length} className="px-5 pt-0 pb-5">
                          {detail}
                        </td>
                      </tr>,
                    ]
                  : []),
              ];
            })}
          </tbody>
        </table>
      </div>

      <ul aria-label={caption} className="flex flex-col gap-3 md:hidden">
        {rows.map((row) => (
          <li
            key={rowKey(row)}
            className={`rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)] ${rowClassName?.(row) ?? ""}`}
          >
            <div className="min-w-0 text-[15px] font-medium leading-6 [overflow-wrap:anywhere]">{primary.cell(row)}</div>
            {phoneFold ? (
              <details className="group mt-1" open={phoneFold.open?.(row) || undefined}>
                <summary className="-mx-1 flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-1 text-[13px] text-[var(--color-muted)] focus-visible:outline-none focus-visible:shadow-[var(--ring)] [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{phoneFold.summary(row)}</span>
                  <span className="shrink-0 font-medium text-[var(--color-primary)]">
                    <span className="group-open:hidden">Change</span>
                    <span className="hidden group-open:inline">Done</span>
                  </span>
                </summary>
                {phoneFields(row)}
              </details>
            ) : (
              phoneFields(row)
            )}
            {expanded?.(row)}
          </li>
        ))}
      </ul>
    </>
  );
}
