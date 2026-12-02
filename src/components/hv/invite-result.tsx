"use client";

import { useActionState } from "react";
import { Input } from "@/components/ui/input";
import type { EmailResult } from "@/lib/email/send";
import { DevOnly } from "./dev-mode";

type InviteResult = { ok?: boolean; error?: string; link?: string | null; email?: EmailResult };

export function InviteEmailStatus({ email }: { email?: EmailResult }) {
  if (!email) return null;
  return (
    <p role="status" className="text-sm">
      {email.status === "sent" ? "Invite emailed. The mail provider accepted it for sending." : email.status === "skipped" ? "Email was skipped." : "Email could not be sent."}
      <DevOnly><span className="block text-soft">{email.detail}</span></DevOnly>
    </p>
  );
}

export function InviteLinkFallback({ link, audience }: { link?: string | null; audience: "Vendor" | "Staff" }) {
  if (!link) return null;
  return (
    <DevOnly>
      <div className="hv-gradient grid gap-2 rounded-2xl p-3 text-sm">
        <label className="grid gap-2">
          Copy the {audience.toLowerCase()} invite link
          <Input readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
        </label>
        {audience === "Vendor" && (
          <p>Paste this link into a private window or separate browser profile. Turn on Dev Mode there to open it as Vikram Vendor.</p>
        )}
      </div>
    </DevOnly>
  );
}

export function ResendInviteForm({ id, audience, action }: {
  id: string;
  audience: "Vendor" | "Staff";
  action: (previous: InviteResult, data: FormData) => Promise<InviteResult>;
}) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className="grid gap-2">
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} className="justify-self-start font-medium text-link underline underline-offset-4">
        {pending ? "Resending..." : "Resend"}
      </button>
      {state.error && <p role="alert">{state.error}</p>}
      {state.ok && <p role="status" className="text-sm">Fresh link created. The previous link is invalid.</p>}
      <InviteEmailStatus email={state.email} />
      <InviteLinkFallback link={state.link} audience={audience} />
    </form>
  );
}
