"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createInviteAction, type InviteFormState } from "./actions";

const CATEGORIES = ["Raw materials", "Logistics", "Packaging", "Electricals", "IT services", "Food and catering", "Office supplies", "Facilities", "Professional services", "Other"];

/** "Invite vendor" (Phase 7.5). Urgent need-by needs a reason; big spend waits for an admin. */
export function InviteForm({ urgentWithinDays, spendThreshold, today }: { urgentWithinDays: number; spendThreshold: number; today: string }) {
  const [state, action, pending] = useActionState(createInviteAction, {} as InviteFormState);
  const [neededBy, setNeededBy] = useState("");
  const [spend, setSpend] = useState("");
  const days = neededBy ? Math.round((new Date(`${neededBy}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000) : null;
  const urgent = days !== null && days < urgentWithinDays;
  const bigSpend = Number(spend.replace(/[^\d]/g, "")) > spendThreshold;
  const err = (f: string) => (state.field === f ? state.error : undefined);
  const inr = (n: number) => (n >= 1e7 ? `₹${n / 1e7} Cr` : `₹${n / 1e5} L`);

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2" noValidate>
      <div className="grid gap-1">
        <Label htmlFor="company_name">Vendor company name *</Label>
        <Input id="company_name" name="company_name" required aria-invalid={!!err("company_name")} />
        {err("company_name") && <p className="text-sm text-destructive">✖ {err("company_name")}</p>}
      </div>
      <div className="grid gap-1">
        <Label htmlFor="contact_email">Vendor contact email *</Label>
        <Input id="contact_email" name="contact_email" type="email" required aria-invalid={!!err("contact_email")} />
        {err("contact_email") && <p className="text-sm text-destructive">✖ {err("contact_email")}</p>}
      </div>
      <div className="grid gap-1">
        <Label htmlFor="needed_by">Needed by *</Label>
        <Input id="needed_by" name="needed_by" type="date" min={today} required value={neededBy} onChange={(e) => setNeededBy(e.target.value)} aria-invalid={!!err("needed_by")} />
        {days !== null && <p className="text-xs text-muted-foreground">{days <= 0 ? "Today" : `${days} day${days === 1 ? "" : "s"} from today`}{urgent ? " — urgent" : ""}</p>}
        {err("needed_by") && <p className="text-sm text-destructive">✖ {err("needed_by")}</p>}
      </div>
      <div className="grid gap-1">
        <Label htmlFor="category">What they will supply *</Label>
        <Input id="category" name="category" list="req-categories" required aria-invalid={!!err("category")} />
        <datalist id="req-categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
        {err("category") && <p className="text-sm text-destructive">✖ {err("category")}</p>}
      </div>
      <div className="grid gap-1">
        <Label htmlFor="spend">Expected yearly spend with them (₹)</Label>
        <Input id="spend" name="expected_annual_spend_inr" inputMode="numeric" value={spend} onChange={(e) => setSpend(e.target.value)} placeholder="e.g. 3000000" />
        {bigSpend && <p className="text-xs text-amber-700 dark:text-amber-400">▲ Above {inr(spendThreshold)}: an admin must confirm this before it counts towards priority.</p>}
      </div>
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="reason">Why does the business need this vendor? *</Label>
        <textarea id="reason" name="reason" rows={2} className="rounded-md border bg-transparent p-2 text-sm" aria-invalid={!!err("reason")} />
        {err("reason") && <p className="text-sm text-destructive">✖ {err("reason")}</p>}
      </div>
      {urgent && (
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="urgent_justification">Needed in under {urgentWithinDays} days — why is it urgent? *</Label>
          <textarea id="urgent_justification" name="urgent_justification" rows={2} className="rounded-md border bg-transparent p-2 text-sm" aria-invalid={!!err("urgent_justification")} />
          <p className="text-xs text-muted-foreground">Urgent invites move up the review queue, so the reason is recorded in the audit log.</p>
          {err("urgent_justification") && <p className="text-sm text-destructive">✖ {err("urgent_justification")}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Send invite"}</Button>
        {state.error && !state.field && <p className="text-sm text-destructive">✖ {state.error}</p>}
        {state.ok && (
          <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
            ✔ Invite created ({state.email}){state.urgent ? " · marked urgent" : ""}{state.spendStatus === "unverified" ? " · spend waiting for admin confirmation" : ""}.
          </p>
        )}
      </div>
      {state.ok && state.link && (
        <div className="rounded-md border border-dashed border-amber-600/60 bg-amber-500/5 p-2 text-sm sm:col-span-2">
          <p>Demo mode — the vendor&apos;s one-time link (email may not be set up):</p>
          <Input readOnly value={state.link} onFocus={(e) => e.currentTarget.select()} aria-label="Vendor invite link" />
        </div>
      )}
    </form>
  );
}
