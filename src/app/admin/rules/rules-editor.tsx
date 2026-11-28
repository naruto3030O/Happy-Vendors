"use client";

import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/dashboard/widgets";
import { VersionedSave } from "@/components/admin/versioned-save";
import { firstIssue, RulesSchema } from "@/lib/config/versions";
import { DOCUMENT_SLOTS, ENTITY_TYPES, SLOT_INFO } from "@/lib/vendor/form";
import { ENTITY_LABELS, type EntityType } from "@/lib/validators";
import { saveRulesAction } from "../actions";

type Rules = Record<string, unknown> & {
  name_match: { pass_at_or_above: number; review_at_or_above: number };
  required_documents: Record<string, string[]>;
  severity: Record<string, string>;
  quality: { blur_min: number; min_dimension_px: number; dark_mean_max: number };
  ai: { low_confidence_below: number; wrong_slot_min_confidence: number };
  pending: { expiry_days: number; reminder_days: number[] };
  large_vendor_spend_inr: number;
  protected_brand_names: string[];
  free_mail_domains: string[];
};

const SEVERITIES = ["blocker", "fixable", "review", "info"] as const;

function Num({ id, label, value, onChange, step = "any", hint }: { id: string; label: string; value: number; onChange: (n: number) => void; step?: string; hint?: string }) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" step={step} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ListField({ id, label, value, onChange, hint }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; hint?: ReactNode }) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>{label}</Label>
      <textarea id={id} rows={3} className="rounded-md border bg-transparent p-2 text-sm" value={value.join(", ")} onChange={(e) => onChange(e.target.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function RulesEditor({ current, nextVersion }: { current: Record<string, unknown>; nextVersion: number }) {
  const [draft, setDraft] = useState<Rules>(() => structuredClone(current) as Rules);
  const [json, setJson] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const set = (fn: (d: Rules) => void) =>
    setDraft((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
  const check = RulesSchema.safeParse(draft);
  const invalid = check.success ? null : firstIssue(check.error);

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Bank holder name matching (Section 9.6)">
          <div className="grid gap-3 sm:grid-cols-2">
            <Num id="nm-pass" label="Pass at or above" value={draft.name_match.pass_at_or_above} onChange={(n) => set((d) => void (d.name_match.pass_at_or_above = n))} hint="Default 0.92" />
            <Num id="nm-review" label="Human review at or above" value={draft.name_match.review_at_or_above} onChange={(n) => set((d) => void (d.name_match.review_at_or_above = n))} hint="Below this: blocker. Default 0.75" />
          </div>
        </Panel>
        <Panel title="Photo quality and AI confidence">
          <div className="grid gap-3 sm:grid-cols-2">
            <Num id="q-blur" label="Blur score minimum" value={draft.quality.blur_min} onChange={(n) => set((d) => void (d.quality.blur_min = n))} hint="Clean photos ≈ 530, blurry ≈ 2" />
            <Num id="q-dark" label="Too dark below (mean 0–255)" value={draft.quality.dark_mean_max} onChange={(n) => set((d) => void (d.quality.dark_mean_max = n))} />
            <Num id="q-min" label="Smallest side (px)" step="1" value={draft.quality.min_dimension_px} onChange={(n) => set((d) => void (d.quality.min_dimension_px = n))} />
            <Num id="ai-low" label="Low confidence below" value={draft.ai.low_confidence_below} onChange={(n) => set((d) => void (d.ai.low_confidence_below = n))} hint="Key fields below this go to a human" />
            <Num id="ai-slot" label="Wrong-slot needs confidence ≥" value={draft.ai.wrong_slot_min_confidence} onChange={(n) => set((d) => void (d.ai.wrong_slot_min_confidence = n))} />
          </div>
        </Panel>
      </div>

      <Panel title="Required documents per business type">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-2 font-medium">Business type</th>
                {DOCUMENT_SLOTS.map((s) => <th key={s} className="py-1 pr-2 font-medium">{SLOT_INFO[s].label.replace(" (optional)", "")}</th>)}
              </tr>
            </thead>
            <tbody>
              {ENTITY_TYPES.map((e) => (
                <tr key={e} className="border-t">
                  <td className="py-1 pr-2">{ENTITY_LABELS[e as EntityType]}</td>
                  {DOCUMENT_SLOTS.map((s) => (
                    <td key={s} className="py-1 pr-2">
                      <input
                        type="checkbox"
                        aria-label={`${SLOT_INFO[s].label} required for ${ENTITY_LABELS[e as EntityType]}`}
                        checked={(draft.required_documents[e] ?? []).includes(s)}
                        onChange={(ev) => set((d) => void (d.required_documents[e] = ev.target.checked ? [...(d.required_documents[e] ?? []), s] : (d.required_documents[e] ?? []).filter((x) => x !== s)))}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Severity per check (Section 10)">
        <p className="mb-2 text-xs text-muted-foreground">Blocker → reject after a human confirms · Fixable → vendor gets a fix list · Review → human queue · Info → noted only.</p>
        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
          {Object.keys(draft.severity).sort().map((code) => (
            <label key={code} className="flex items-center justify-between gap-2 text-sm">
              <span className="font-mono text-xs">{code}</span>
              <select className="h-7 rounded-md border bg-transparent px-1" value={draft.severity[code]} onChange={(e) => set((d) => void (d.severity[code] = e.target.value))}>
                {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          ))}
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Pending applications and large vendors">
          <div className="grid gap-3 sm:grid-cols-2">
            <Num id="p-exp" label="Pending expires after (days)" step="1" value={draft.pending.expiry_days} onChange={(n) => set((d) => void (d.pending.expiry_days = n))} />
            <ListField id="p-rem" label="Vendor reminders on days" value={draft.pending.reminder_days.map(String)} onChange={(v) => set((d) => void (d.pending.reminder_days = v.map(Number)))} />
            <Num id="large" label="'Large vendor' from (₹ per year)" step="1" value={draft.large_vendor_spend_inr} onChange={(n) => set((d) => void (d.large_vendor_spend_inr = n))} hint="Free-mail on a large vendor → review" />
          </div>
        </Panel>
        <Panel title="Brands and email domains">
          <div className="grid gap-3">
            <ListField id="brands" label="Protected brand names (E10)" value={draft.protected_brand_names} onChange={(v) => set((d) => void (d.protected_brand_names = v))} hint="A brand name without a verified partner match is an impersonation signal." />
            <ListField id="freemail" label="Free-mail domains" value={draft.free_mail_domains} onChange={(v) => set((d) => void (d.free_mail_domains = v))} />
          </div>
        </Panel>
      </div>

      <Panel title="Advanced: edit as JSON">
        {json === null ? (
          <button type="button" className="justify-self-start text-sm underline" onClick={() => setJson(JSON.stringify(draft, null, 2))}>Open the full rules as JSON (priority weights, everything else)</button>
        ) : (
          <div className="grid gap-2">
            <textarea aria-label="Rules JSON" rows={16} className="rounded-md border bg-transparent p-2 font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} />
            {jsonError && <p className="text-sm text-destructive">✖ {jsonError}</p>}
            <div className="flex gap-3 text-sm">
              <button type="button" className="underline" onClick={() => { try { const parsed = JSON.parse(json); setDraft(parsed); setJsonError(null); setJson(null); } catch (e) { setJsonError(e instanceof Error ? e.message : "Invalid JSON"); } }}>Apply JSON to the form</button>
              <button type="button" className="underline" onClick={() => { setJson(null); setJsonError(null); }}>Cancel</button>
            </div>
          </div>
        )}
      </Panel>

      <VersionedSave before={current} after={draft} nextVersion={nextVersion} note="This affects new runs only. Runs already made keep the version they used." save={(d) => saveRulesAction(d)} invalid={invalid} />
    </div>
  );
}
