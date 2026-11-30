"use client";

import { useState } from "react";
import { Insight } from "@/components/hv/text";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/dashboard/widgets";
import { VersionedSave } from "@/components/admin/versioned-save";
import { firstIssue, SettingsSchema, type SettingsDoc } from "@/lib/config/versions";
import { saveSettingsAction } from "./actions";

/** Security policy (Section 11/13) or Autonomy + SLA + demo mode — one versioned settings document. */
export function SettingsEditor({ current, section, nextVersion }: { current: SettingsDoc; section: "security" | "autonomy"; nextVersion: number }) {
  const [d, setD] = useState<SettingsDoc>(() => structuredClone(current));
  const set = (fn: (x: SettingsDoc) => void) => setD((p) => { const n = structuredClone(p); fn(n); return n; });
  const check = SettingsSchema.safeParse(d);
  const p = d.session_policy;

  return (
    <div className="grid gap-4">
      {section === "security" ? (
        <Panel title="Sessions and sign-in">
          <div className="grid gap-4">
            <div className="grid gap-1">
              <Label htmlFor="idle">Sign out after inactivity</Label>
              <select id="idle" className="h-9 max-w-xs rounded-md border bg-transparent px-2 text-sm" value={p.idle_timeout_minutes} onChange={(e) => set((x) => void (x.session_policy.idle_timeout_minutes = Number(e.target.value) as 15 | 30 | 60))}>
                {[15, 30, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}
              </select>
              <Insight>A warning appears 60 seconds before. Work in progress is saved, so nothing is lost.</Insight>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={p.require_relogin_every_session} onChange={(e) => set((x) => void (x.session_policy.require_relogin_every_session = e.target.checked))} />
              <span>Require a fresh sign-in every time the browser is opened</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={p.step_up_before_decision} onChange={(e) => set((x) => void (x.session_policy.step_up_before_decision = e.target.checked))} />
              <span>Ask reviewers to re-enter their password before every final Approve / Reject / Request info (step-up)</span>
            </label>
            <div className="grid gap-1">
              <Label htmlFor="domain">Allowed staff email domain</Label>
              <Input id="domain" className="max-w-xs" placeholder="e.g. happyvendors.in — empty allows any" value={p.allowed_staff_email_domain ?? ""} onChange={(e) => set((x) => void (x.session_policy.allowed_staff_email_domain = e.target.value.trim() ? e.target.value : null))} />
              <Insight>Staff accounts outside this domain can&apos;t sign in. Make sure your own email matches before saving.</Insight>
            </div>
          </div>
        </Panel>
      ) : (
        <>
          <Panel title="Autonomy level">
            <div className="grid gap-3 text-base">
              <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 ${d.autonomy_level === "assist" ? "border-ink ring-1 ring-ink" : "border-line"}`}>
                <input type="radio" className="mt-1" checked={d.autonomy_level === "assist"} onChange={() => set((x) => void (x.autonomy_level = "assist"))} />
                <span><strong>A person confirms every decision</strong><span className="block text-soft">Every application ends with a reviewer, who sees the AI&apos;s recommendation and confirms it.</span></span>
              </label>
              <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 ${d.autonomy_level === "auto_clean" ? "border-ink ring-1 ring-ink" : "border-line"}`}>
                <input type="radio" className="mt-1" checked={d.autonomy_level === "auto_clean"} onChange={() => set((x) => void (x.autonomy_level = "auto_clean"))} />
                <span><strong>Approve clean applications automatically</strong><span className="block text-soft">An application where every check passed is approved straight away; everything else goes to a reviewer. A rejection always needs a person.</span></span>
              </label>
            </div>
          </Panel>
          <Panel title="Review deadlines by priority">
            <div className="grid max-w-xl gap-3 sm:grid-cols-3">
              {(["tier1", "high", "standard"] as const).map((t) => (
                <div key={t} className="grid gap-1">
                  <Label htmlFor={`sla-${t}`}>{t === "tier1" ? "Tier 1 (strategic)" : t === "high" ? "High priority" : "Standard"}</Label>
                  <div className="flex items-center gap-2">
                    <Input id={`sla-${t}`} type="number" min={1} value={d.sla_hours[t]} onChange={(e) => set((x) => void (x.sla_hours[t] = Number(e.target.value)))} />
                    <span className="text-sm text-soft">hours</span>
                  </div>
                </div>
              ))}
            </div>
            <Insight className="mt-3">A reminder at 50 % of the time, “urgent” at 80 %, and the admins are told at 100 %. New cases only.</Insight>
          </Panel>
          <Panel title="Demo mode">
            <label className="flex cursor-pointer items-start gap-3 text-base">
              <input type="checkbox" className="mt-1" checked={d.demo_mode} onChange={(e) => set((x) => void (x.demo_mode = e.target.checked))} />
              <span>One-click demo accounts on the sign-in pages, test-case filling in the vendor form, and “move along the deadline” buttons on cases — all behind the Dev Mode switch. Turn off for real use.</span>
            </label>
          </Panel>
        </>
      )}
      <VersionedSave before={current} after={d} nextVersion={nextVersion} note={section === "security" ? "Session rules apply from the next request; existing sessions are checked against the new policy." : "Applies to new runs and new review cases."} save={(x) => saveSettingsAction(x)} invalid={check.success ? null : firstIssue(check.error)} />
    </div>
  );
}
