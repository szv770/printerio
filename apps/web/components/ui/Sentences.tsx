import { Fragment, type ReactNode } from "react";
import { isRtlText, splitSentences } from "@/lib/ui/sentences";

/**
 * Keeps each sentence of a title or short text together: when it does not fit on one line, a new sentence starts on a
 * new line. Two sentences stay side by side when they fit; three or more long ones are stacked. Wrapped lines are
 * balanced by the parent (globals.css). Anything that is not a plain string is shown unchanged.
 */
export function Sentences({ children }: { children: ReactNode }) {
  if (typeof children !== "string") return <>{children}</>;
  const parts = splitSentences(children);
  if (parts.length < 2) return <>{children}</>;
  const shape = parts.length > 2 && children.length > 45 ? "block" : "inline-block";
  return (
    // Right-to-left text needs the direction here, or the sentences would be laid out left to right.
    <span dir={isRtlText(children) ? "rtl" : undefined}>
      {parts.map((s, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          <span className={`${shape} max-w-full [text-wrap:balance]`}>{s}</span>
        </Fragment>
      ))}
    </span>
  );
}
