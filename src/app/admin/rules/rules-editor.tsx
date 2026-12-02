"use client";

import { useState, type ReactNode } from "react";
import { DevOnly } from "@/components/hv/dev-mode";
import { checkLabel, SEVERITY_LABEL } from "@/lib/labels";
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
  critical_categories: string[];
  invites: { urgent_within_days: number; spend_confirm_above_inr: number; expiry_days: number };
  priority_weights: {
    need_by: { max: number; bands_days: { within: number; points: number }[] };
    critical_category: number;
    no_approved_vendor_in_category: number;
    strategic_partner: number;
    annual_spend: { max: number; bands_inr: { below: number | null; points: number }[] };
    msme_micro_small: number;
    aging: { points_per_hour: number; max: number };
    high_tier_at_or_above: number;
  };
};

const SEVERITIES = ["blocker", "fixable", "review", "info"] as const;

function Num({ id, label, value, onChange, step = "any", hint, unit }: { id: string; label: string; value: number; onChange: (n: number) => void; step?: string; hint?: string; unit?: string }) {
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" step={step} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))} />
        {unit && <span className="shrink-0 text-sm text-soft">{unit}</span>}
      </div>
      {hint && <p className="text-sm text-soft">{hint}</p>}
    </div>
  );
}

function ListField({ id, label, value, onChange, hint }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; hint?: ReactNode }) {
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <textarea id={id} rows={3} className="w-full rounded-xl border border-line bg-white p-3 text-base" value={value.join(", ")} onChange={(e) => onChange(e.target.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))} />
      {hint && <p className="text-sm text-soft">{hint}</p>}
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
    <div className="grid gap-10">
      {/* A small index: jump to a part of the rules. */}
      <nav aria-label="Rules sections" className="flex flex-wrap gap-x-6 gap-y-2 text-base">
        <span className="text-soft">Jump to:</span>
        <a href="#thresholds" className="font-medium text-link underline underline-offset-4">Thresholds</a>
        <a href="#required-documents" className="font-medium text-link underline underline-offset-4">Required documents</a>
        <a href="#severity" className="font-medium text-link underline underline-offset-4">Severity / failure handling</a>
        <a href="#priority" className="font-medium text-link underline underline-offset-4">Priority score</a>
      </nav>
      <div id="thresholds" className="grid scroll-mt-28 gap-x-12 gap-y-10 lg:grid-cols-2">
        <Panel title="Bank holder name matching">
          <div className="grid gap-3 sm:grid-cols-2">
            <Num id="nm-pass" label="Pass at or above" value={draft.name_match.pass_at_or_above} onChange={(n) => set((d) => void (d.name_match.pass_at_or_above = n))} unit="0–1" hint="Default 0.92" />
            <Num id="nm-review" label="Human review at or above" value={draft.name_match.review_at_or_above} onChange={(n) => set((d) => void (d.name_match.review_at_or_above = n))} unit="0–1" hint="Below this the case is blocked. Default 0.75" />
          </div>
        </Panel>
        <Panel title="Photo quality and AI confidence">
          <div className="grid gap-3 sm:grid-cols-2">
            <Num id="q-blur" unit="score" label="Blur score minimum" value={draft.quality.blur_min} onChange={(n) => set((d) => void (d.quality.blur_min = n))} hint="Clean photos ≈ 530, blurry ≈ 2" />
            <Num id="q-dark" unit="0–255" label="Too dark below (average brightness)" value={draft.quality.dark_mean_max} onChange={(n) => set((d) => void (d.quality.dark_mean_max = n))} />
            <Num id="q-min" unit="px" label="Smallest side" step="1" value={draft.quality.min_dimension_px} onChange={(n) => set((d) => void (d.quality.min_dimension_px = n))} />
            <Num id="ai-low" unit="0–1" label="Low confidence below" value={draft.ai.low_confidence_below} onChange={(n) => set((d) => void (d.ai.low_confidence_below = n))} hint="Key fields below this go to a human" />
            <Num id="ai-slot" unit="0–1" label="Wrong document needs confidence of at least" value={draft.ai.wrong_slot_min_confidence} onChange={(n) => set((d) => void (d.ai.wrong_slot_min_confidence = n))} />
          </div>
        </Panel>
      </div>

      <Panel id="required-documents" title="Required documents per business type">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[45rem] text-base">
            <thead>
              <tr className="text-left text-sm text-soft">
                <th className="py-2 pr-3 font-medium">Business type</th>
                {DOCUMENT_SLOTS.map((s) => <th key={s} className="py-2 pr-3 font-medium">{SLOT_INFO[s].label.replace(" (optional)", "")}</th>)}
              </tr>
            </thead>
            <tbody>
              {ENTITY_TYPES.map((e) => (
                <tr key={e} className="border-t border-[#E6E6E6]">
                  <td className="py-3 pr-3">{ENTITY_LABELS[e as EntityType]}</td>
                  {DOCUMENT_SLOTS.map((s) => (
                    <td key={s} className="py-3 pr-3">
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

      <Panel id="severity" title="What each check does when it fails">
        <p className="mb-4 text-base text-soft">Blocker → rejected after a person confirms · Vendor can fix → the vendor gets a fix list · Needs a person → goes to the review queue · Note → recorded only.</p>
        <div className="grid gap-x-10 sm:grid-cols-2">
          {Object.keys(draft.severity).sort((a, b) => checkLabel(a).localeCompare(checkLabel(b))).map((code) => (
            <label key={code} className="flex items-center justify-between gap-4 border-b border-[#E6E6E6] py-2.5 text-base">
              <span>
                {checkLabel(code)}
                <DevOnly><span className="block text-sm text-soft">{code}</span></DevOnly>
              </span>
              <select className="w-44 shrink-0" value={draft.severity[code]} onChange={(e) => set((d) => void (d.severity[code] = e.target.value))}>
                {SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABEL[s] ?? s}</option>)}
              </select>
            </label>
          ))}
        </div>
      </Panel>

      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
        <Panel title="Pending applications and large vendors">
          <div className="grid gap-3 sm:grid-cols-2">
            <Num id="p-exp" unit="days" label="Pending expires after" step="1" value={draft.pending.expiry_days} onChange={(n) => set((d) => void (d.pending.expiry_days = n))} />
            <ListField id="p-rem" label="Vendor reminders on days" value={draft.pending.reminder_days.map(String)} onChange={(v) => set((d) => void (d.pending.reminder_days = v.map(Number)))} />
            <Num id="large" label="'Large vendor' from" unit="₹ / year" step="1" value={draft.large_vendor_spend_inr} onChange={(n) => set((d) => void (d.large_vendor_spend_inr = n))} hint="A large vendor using a free email address goes to a person" />
          </div>
        </Panel>
        <Panel title="Brands and email domains">
          <div className="grid gap-3">
            <ListField id="brands" label="Protected brand names" value={draft.protected_brand_names} onChange={(v) => set((d) => void (d.protected_brand_names = v))} hint="A brand name without a verified partner match is an impersonation signal." />
            <ListField id="freemail" label="Free-mail domains" value={draft.free_mail_domains} onChange={(v) => set((d) => void (d.free_mail_domains = v))} />
          </div>
        </Panel>
      </div>

      <Panel id="priority" title="Priority score">
        <p className="mb-4 text-base text-soft">Changes the queue order only, never the checks. The total is capped at 100.</p>
        <div className="grid gap-4">
          <div>
            <p className="mb-2 text-base font-medium">Needed by (invited vendors only)</p>
            <div className="grid gap-2 sm:grid-cols-4">
              {draft.priority_weights.need_by.bands_days.map((b, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 rounded-3xl bg-lilac p-4">
                  <Num id={`nb-d-${i}`} label="Within days" step="1" value={b.within} onChange={(n) => set((d) => void (d.priority_weights.need_by.bands_days[i].within = n))} />
                  <Num id={`nb-p-${i}`} label="Points" unit="pts" step="1" value={b.points} onChange={(n) => set((d) => void (d.priority_weights.need_by.bands_days[i].points = n))} />
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Num id="w-crit" label="Critical category" step="1" value={draft.priority_weights.critical_category} onChange={(n) => set((d) => void (d.priority_weights.critical_category = n))} />
            <Num id="w-none" label="No approved vendor in category" step="1" value={draft.priority_weights.no_approved_vendor_in_category} onChange={(n) => set((d) => void (d.priority_weights.no_approved_vendor_in_category = n))} />
            <Num id="w-partner" label="Strategic partner" step="1" value={draft.priority_weights.strategic_partner} onChange={(n) => set((d) => void (d.priority_weights.strategic_partner = n))} />
            <Num id="w-spend" label="Confirmed spend (max)" step="1" value={draft.priority_weights.annual_spend.max} onChange={(n) => set((d) => void (d.priority_weights.annual_spend.max = n))} />
            <Num id="w-msme" label="Verified micro/small MSME" step="1" value={draft.priority_weights.msme_micro_small} onChange={(n) => set((d) => void (d.priority_weights.msme_micro_small = n))} />
            <Num id="w-age" label="Waiting: points per hour" step="1" value={draft.priority_weights.aging.points_per_hour} onChange={(n) => set((d) => void (d.priority_weights.aging.points_per_hour = n))} />
            <Num id="w-agemax" label="Waiting: max" step="1" value={draft.priority_weights.aging.max} onChange={(n) => set((d) => void (d.priority_weights.aging.max = n))} />
            <Num id="w-high" label="'High' tier from score" step="1" value={draft.priority_weights.high_tier_at_or_above} onChange={(n) => set((d) => void (d.priority_weights.high_tier_at_or_above = n))} hint="Strategic partners are always Tier 1" />
          </div>
          <ListField id="critical" label="Critical categories" value={draft.critical_categories} onChange={(v) => set((d) => void (d.critical_categories = v))} hint="Categories the business can't run without (matched case-insensitively)." />
        </div>
      </Panel>

      <Panel title="Vendor invites (requesters)">
        <div className="grid gap-3 sm:grid-cols-3">
          <Num id="inv-urgent" unit="days" label="Urgent if needed within" step="1" value={draft.invites.urgent_within_days} onChange={(n) => set((d) => void (d.invites.urgent_within_days = n))} hint="Sooner than this needs a written justification" />
          <Num id="inv-spend" unit="₹" label="An admin confirms spend above" step="1" value={draft.invites.spend_confirm_above_inr} onChange={(n) => set((d) => void (d.invites.spend_confirm_above_inr = n))} hint="Default ₹50 L" />
          <Num id="inv-exp" unit="days" label="Invite link valid for" step="1" value={draft.invites.expiry_days} onChange={(n) => set((d) => void (d.invites.expiry_days = n))} />
        </div>
      </Panel>

      <Panel title="Advanced: edit as JSON">
        {json === null ? (
          <button type="button" className="justify-self-start text-base font-medium text-link underline underline-offset-4" onClick={() => setJson(JSON.stringify(draft, null, 2))}>Open the full rules as JSON (priority weights, everything else)</button>
        ) : (
          <div className="grid gap-2">
            <textarea aria-label="Rules JSON" rows={16} className="rounded-md border bg-transparent p-2 font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} />
            {jsonError && <p className="text-base text-[#C62828]">{jsonError}</p>}
            <div className="flex gap-3 text-sm">
              <button type="button" className="font-medium text-link underline underline-offset-4" onClick={() => { try { const parsed = JSON.parse(json); setDraft(parsed); setJsonError(null); setJson(null); } catch (e) { setJsonError(e instanceof Error ? e.message : "Invalid JSON"); } }}>Apply JSON to the form</button>
              <button type="button" className="font-medium text-link underline underline-offset-4" onClick={() => { setJson(null); setJsonError(null); }}>Cancel</button>
            </div>
          </div>
        )}
      </Panel>

      <VersionedSave before={current} after={draft} nextVersion={nextVersion} note="This affects new runs only. Runs already made keep the version they used." save={(d) => saveRulesAction(d)} invalid={invalid} />
    </div>
  );
}
