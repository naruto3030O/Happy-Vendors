"use client";

import { Check } from "lucide-react";
import { useActionState, useState } from "react";
import { DemoBox } from "@/components/hv/dev-mode";
import { InviteEmailStatus, InviteLinkFallback } from "@/components/hv/invite-result";
import { btn, Note } from "@/components/hv/ui";
import { ErrorText, Field, inputClass, TextInput, WarnText } from "@/components/vendor/fields";
import { cn } from "@/lib/utils";
import { createInviteAction, type InviteFormState } from "./actions";

const CATEGORIES = ["Raw materials", "Logistics", "Packaging", "Electricals", "IT services", "Food and catering", "Office supplies", "Facilities", "Professional services", "Other"];

type Values = { company_name: string; contact_email: string; needed_by: string; category: string; spend: string; reason: string; urgent_justification: string };
const EMPTY: Values = { company_name: "", contact_email: "", needed_by: "", category: "", spend: "", reason: "", urgent_justification: "" };

const inr = (n: number) => (n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)} crore` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(2)} lakh` : `₹${n.toLocaleString("en-IN")}`);

/** "Invite a vendor": urgent need-by needs a reason; big spend waits for an admin to confirm. */
export function InviteForm({ urgentWithinDays, spendThreshold, today }: { urgentWithinDays: number; spendThreshold: number; today: string }) {
  const [v, setV] = useState<Values>(EMPTY);
  const [state, action, pending] = useActionState(async (previous: InviteFormState, formData: FormData) => {
    const result = await createInviteAction(previous, formData);
    if (result.ok) setV(EMPTY);
    return result;
  }, {});
  const set = (k: keyof Values) => (val: string) => setV((p) => ({ ...p, [k]: val }));
  const days = v.needed_by ? Math.round((new Date(`${v.needed_by}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000) : null;
  const urgent = days !== null && days < urgentWithinDays;
  const spendN = Number(v.spend.replace(/[^\d]/g, ""));
  const bigSpend = spendN > spendThreshold;
  const issue = (f: string) => (state.field === f && state.error ? { error: state.error } : undefined);
  const addDays = (n: number) => new Date(new Date(`${today}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

  const [dismissed, setDismissed] = useState<InviteFormState | null>(null);

  if (state.ok && state !== dismissed) {
    return (
      <div className="grid gap-4">
        <Note tone="ok" role="status" icon={<Check />}>
          Invite created for {state.company}.
          {state.urgent && " Marked urgent."}
          {state.spendStatus === "unverified" && " Spend needs Admin confirmation."}
        </Note>
        <InviteEmailStatus email={state.email} />
        <div className="flex flex-wrap gap-3">
          <a href={`#invite-${state.id}`} className={btn("outline", "md")}>View invite</a>
          <button type="button" className={btn("dark", "md")} onClick={() => setDismissed(state)}>New request</button>
        </div>
        <InviteLinkFallback link={state.link} audience="Vendor" />
      </div>
    );
  }

  return (
    <>
      <DemoBox title="fill the invite with a test case" className="mb-8">
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className={btn("dark", "md")}
            onClick={() =>
              setV({ company_name: "Kaveri Spices Private Limited", contact_email: "orders@kaverispices.example", needed_by: addDays(2), category: "Raw materials", spend: "3000000", reason: "New spice supplier for the Bengaluru plant; current supplier is out of stock.", urgent_justification: "Production line stops on Friday without this raw material." })
            }
          >
            Urgent MSME supplier
          </button>
          <button
            type="button"
            className={btn("soft", "md")}
            onClick={() => setV({ company_name: "Bharat Logistics Private Limited", contact_email: "accounts@bharatlogistics.example", needed_by: addDays(20), category: "Logistics", spend: "8000000", reason: "Second transport partner for the southern region.", urgent_justification: "" })}
          >
            Spend needs Admin confirmation (₹80 lakh)
          </button>
        </div>
      </DemoBox>

      <form action={action} className="grid gap-x-12 gap-y-8 md:grid-cols-2" noValidate>
        {/* The styled inputs are controlled (so a test case can fill them); these carry their values. */}
        <input type="hidden" name="company_name" value={v.company_name} />
        <input type="hidden" name="contact_email" value={v.contact_email} />
        <input type="hidden" name="category" value={v.category} />
        <input type="hidden" name="expected_annual_spend_inr" value={v.spend} />
        <Field name="company_name" label="Vendor company name" required issue={issue("company_name")}>
          <TextInput name="company_name" value={v.company_name} onChange={set("company_name")} invalid={!!issue("company_name")} autoComplete="off" />
        </Field>
        <Field name="contact_email" label="Vendor contact email" required issue={issue("contact_email")} hint="We send them a one-time link to start their application.">
          <TextInput name="contact_email" type="email" value={v.contact_email} onChange={set("contact_email")} invalid={!!issue("contact_email")} inputMode="email" autoComplete="off" />
        </Field>
        <Field
          name="needed_by"
          label="Needed by"
          required
          issue={issue("needed_by")}
          hint={days !== null ? `${days <= 0 ? "Today" : `${days} day${days === 1 ? "" : "s"} from today`}${urgent ? " — urgent" : ""}` : "The sooner the date, the higher they sit in the review queue."}
        >
          <input id="f-needed_by" name="needed_by" type="date" min={today} required value={v.needed_by} onChange={(e) => set("needed_by")(e.target.value)} aria-invalid={!!issue("needed_by")} aria-describedby="f-needed_by-msg" className={inputClass} />
        </Field>
        <Field name="category" label="What they will supply" required issue={issue("category")}>
          <>
            <TextInput name="category" value={v.category} onChange={set("category")} invalid={!!issue("category")} list="req-categories" />
            <datalist id="req-categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
          </>
        </Field>
        <Field name="expected_annual_spend_inr" label="Expected yearly spend with them (₹)" hint={spendN ? inr(spendN) : "Counts towards priority. Only what you enter here counts, never what the vendor types."}>
          <TextInput name="expected_annual_spend_inr" value={v.spend} onChange={set("spend")} inputMode="numeric" placeholder="e.g. 3000000" />
        </Field>
        <div className="grid content-end">{bigSpend && <WarnText>Above {inr(spendThreshold)}: an admin must confirm this before it counts towards priority.</WarnText>}</div>
        <div className="md:col-span-2">
          <Field name="reason" label="Why does the business need this vendor?" required issue={issue("reason")}>
            <textarea id="f-reason" name="reason" rows={3} value={v.reason} onChange={(e) => set("reason")(e.target.value)} aria-invalid={!!issue("reason")} aria-describedby="f-reason-msg" className={cn(inputClass, "h-auto py-3 md:h-auto")} />
          </Field>
        </div>
        {urgent && (
          <div className="md:col-span-2">
            <Field name="urgent_justification" label={`Needed in under ${urgentWithinDays} days — why is it urgent?`} required issue={issue("urgent_justification")} hint="Urgent invites move up the review queue, so the reason is recorded in the audit log.">
              <textarea id="f-urgent_justification" name="urgent_justification" rows={2} value={v.urgent_justification} onChange={(e) => set("urgent_justification")(e.target.value)} aria-invalid={!!issue("urgent_justification")} aria-describedby="f-urgent_justification-msg" className={cn(inputClass, "h-auto py-3 md:h-auto")} />
            </Field>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-5 md:col-span-2">
          <button type="submit" disabled={pending} className={btn("dark", "lg", "h-14 min-w-56 text-lg")}>{pending ? "Sending…" : "Send invite"}</button>
          {state.error && !state.field && <ErrorText>{state.error}</ErrorText>}
        </div>
      </form>
    </>
  );
}
