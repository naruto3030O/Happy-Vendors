"use client";

import { useActionState } from "react";
import { submitApplication, type ApplyState } from "./actions";

type Defaults = Record<string, string>;

const SLOT_LABELS: [string, string][] = [
  ["gst_certificate", "GST certificate"],
  ["pan_card", "PAN card"],
  ["cancelled_cheque", "Cancelled cheque"],
  ["incorporation_certificate", "Incorporation certificate"],
];

function Field({ name, label, d, type = "text", required = true }: { name: string; label: string; d: Defaults; type?: string; required?: boolean }) {
  return (
    <label className="grid gap-1 text-sm">
      <span>
        {label}
        {required && " *"}
      </span>
      <input name={name} type={type} defaultValue={d[name] ?? ""} className="rounded border px-2 py-1 font-mono" />
    </label>
  );
}

/** Plain Phase 3 test form. The real wizard (with AI pre-fill, live hints and autosave) is Phase 6. */
export function ApplyForm({ defaults, idempotencyKey }: { defaults: Defaults; idempotencyKey: string }) {
  const [state, action, pending] = useActionState<ApplyState, FormData>(submitApplication, {});
  const d = defaults;
  return (
    <form action={action} className="grid max-w-3xl gap-6">
      <input type="hidden" name="idempotency_key" value={idempotencyKey} />

      <fieldset className="grid gap-3 rounded border p-4 sm:grid-cols-2">
        <legend className="px-1 font-semibold">Company</legend>
        <Field name="legal_name" label="Legal name" d={d} />
        <Field name="trade_name" label="Trade name" d={d} required={false} />
        <label className="grid gap-1 text-sm">
          <span>Business type *</span>
          <select name="entity_type" defaultValue={d.entity_type ?? "private_limited"} className="rounded border px-2 py-1">
            <option value="private_limited">Private Limited</option>
            <option value="public_limited">Public Limited</option>
            <option value="llp">LLP</option>
            <option value="partnership">Partnership</option>
            <option value="proprietorship">Proprietorship</option>
          </select>
        </label>
        <Field name="category" label="Category" d={d} required={false} />
        <Field name="address_line" label="Address" d={d} />
        <Field name="city" label="City" d={d} />
        <Field name="state" label="State" d={d} />
        <Field name="pincode" label="PIN code" d={d} />
        <Field name="contact_name" label="Contact name" d={d} />
        <Field name="contact_email" label="Contact email" d={d} type="email" />
        <Field name="contact_phone" label="Contact phone" d={d} />
        <Field name="website" label="Website" d={d} required={false} />
        <Field name="expected_annual_spend_inr" label="Expected annual spend (₹)" d={d} required={false} />
      </fieldset>

      <fieldset className="grid gap-3 rounded border p-4 sm:grid-cols-2">
        <legend className="px-1 font-semibold">Tax</legend>
        <Field name="gstin" label="GSTIN" d={d} />
        <Field name="pan" label="PAN" d={d} />
        <Field name="cin_or_llpin" label="CIN / LLPIN" d={d} required={false} />
      </fieldset>

      <fieldset className="grid gap-3 rounded border p-4 sm:grid-cols-2">
        <legend className="px-1 font-semibold">Bank</legend>
        <Field name="holder_name" label="Account holder name" d={d} />
        <Field name="ifsc" label="IFSC" d={d} />
        <Field name="account_number" label="Account number" d={d} />
        <Field name="account_number_confirm" label="Confirm account number" d={d} />
      </fieldset>

      <fieldset className="grid gap-3 rounded border p-4">
        <legend className="px-1 font-semibold">Documents (PDF, JPG, PNG or HEIC · max 10 MB each)</legend>
        {SLOT_LABELS.map(([slot, label]) => (
          <label key={slot} className="grid gap-1 text-sm">
            <span>{label}</span>
            <input type="file" name={`file_${slot}`} accept="application/pdf,image/jpeg,image/png,image/heic,.heic" />
          </label>
        ))}
      </fieldset>

      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          ⚠ {state.error}
        </p>
      )}
      <div>
        <button type="submit" disabled={pending} className="rounded bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">
          {pending ? "Uploading…" : "Submit application"}
        </button>
        <p className="mt-2 text-xs text-muted-foreground">Automated checks usually take under a minute.</p>
      </div>
    </form>
  );
}
