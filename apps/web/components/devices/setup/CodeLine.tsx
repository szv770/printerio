"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui";

/** One short line with Copy. If copying fails the whole text is shown, selectable, so it can be copied by hand. */
export function CodeLine({ value, name }: { value: string; name: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const [whole, setWhole] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("failed");
      setWhole(true);
    }
  }
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-1.5 pl-3">
        <button
          type="button"
          onClick={() => setWhole((w) => !w)}
          aria-expanded={whole}
          aria-label={`Show the whole ${name}`}
          dir="ltr"
          className={`min-w-0 flex-1 text-left font-mono text-[13px] text-[var(--color-text-2)] ${whole ? "break-all select-all" : "truncate"}`}
        >
          {value}
        </button>
        <Button type="button" variant={state === "copied" ? "success" : "primary"} onClick={copy} aria-label={`Copy ${name}`}>
          {state === "copied" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {state === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <p role="status" className="text-[13px] text-[var(--color-danger)]">
        {state === "failed" ? "Could not copy. Select the text and copy it by hand." : ""}
      </p>
    </div>
  );
}
