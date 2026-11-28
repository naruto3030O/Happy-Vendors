"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { inviteStaffAction, type InviteStaffState } from "../actions";

/** "Invite staff": work email + role → a one-time link (48 h). No password is set by the admin. */
export function InviteStaffForm({ domain }: { domain: string | null }) {
  const [state, action, pending] = useActionState(inviteStaffAction, {} as InviteStaffState);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-3">
      <div className="grid gap-1">
        <Label htmlFor="is-name">Full name</Label>
        <Input id="is-name" name="full_name" autoComplete="off" />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="is-email">Work email *</Label>
        <Input id="is-email" name="email" type="email" required placeholder={domain ? `name@${domain}` : "name@company.com"} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="is-role">Role *</Label>
        <select id="is-role" name="role" className="h-9 rounded-md border bg-transparent px-2 text-sm" defaultValue="requester">
          <option value="requester">Requester — invites vendors</option>
          <option value="reviewer">Reviewer — reviews applications</option>
          <option value="admin">Admin — everything</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Send invite"}</Button>
        <span className="text-xs text-muted-foreground">{domain ? `Only @${domain} addresses (Security settings).` : "Any email domain is allowed — set one under Security."} The link works once, for 48 hours.</span>
        {state.error && <p className="text-sm text-destructive">✖ {state.error}</p>}
        {state.ok && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">✔ Invite created ({state.email}).</p>}
      </div>
      {state.ok && state.link && (
        <div className="rounded-md border border-dashed border-amber-600/60 bg-amber-500/5 p-2 text-sm sm:col-span-3">
          <p>Demo mode — the invite link (email may not be set up):</p>
          <Input readOnly value={state.link} aria-label="Staff invite link" />
        </div>
      )}
    </form>
  );
}
