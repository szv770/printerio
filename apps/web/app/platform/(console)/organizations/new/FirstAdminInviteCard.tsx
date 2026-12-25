"use client";

import { useState, useSyncExternalStore } from "react";
import { Button, Card, buttonClass } from "@/components/ui";
import { buildInviteUrl } from "@/lib/auth/invite-link";
import { firstAdminEmail, mailtoLink } from "@/lib/platform/first-admin";

const noChange = () => () => {};

/** The first admin's invite link, and an email ready to send by hand. Printio sends no email itself. */
export function FirstAdminInviteCard({ code, email, schoolName, contactName }: { code: string; email: string; schoolName: string; contactName?: string }) {
  // The link uses the address this page is open on.
  const origin = useSyncExternalStore(noChange, () => window.location.origin, () => "");
  const url = buildInviteUrl(origin, code);
  const message = firstAdminEmail({ schoolName, contactName, email, url });
  return (
    <Card>
      <h2 className="text-base font-semibold">Send the first admin their invite</h2>
      <p className="mt-1 text-sm text-[var(--color-muted)]">Printio has not sent anything. Copy this and send it to {email} yourself.</p>

      <p className="mt-4 text-[13px] font-medium">Invite link</p>
      <p className="mt-1 break-all rounded-lg bg-[var(--color-surface-2)] px-3 py-2 text-sm">{url}</p>
      <div className="mt-2">
        <Copy text={url} label="Copy link" />
      </div>

      <p className="mt-4 text-[13px] font-medium">Email text</p>
      <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-[var(--color-surface-2)] px-3 py-2 text-sm">
        {`Subject: ${message.subject}\n\n${message.body}`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Copy text={`Subject: ${message.subject}\n\n${message.body}`} label="Copy email" />
        <a className={buttonClass("secondary", "sm")} href={mailtoLink(email, message.subject, message.body)}>
          Open in my email
        </a>
      </div>
    </Card>
  );
}

function Copy({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="secondary" onClick={copy}>
        {state === "copied" ? "Copied" : label}
      </Button>
      <span role="status" className="text-xs text-[var(--color-danger)]">
        {state === "failed" ? "Could not copy. Select the text and copy it." : ""}
      </span>
    </span>
  );
}
