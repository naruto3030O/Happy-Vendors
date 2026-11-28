"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DocumentSlotCard, type SlotDoc } from "@/components/vendor/document-slot";
import { AccountInputs, Field, fieldId, GstinInput, IfscInput, PanInput, PhoneInput, PincodeInput, SelectInput, TextInput } from "@/components/vendor/fields";
import { ENTITY_LABELS, sanitizeId, STATES, validateAccountNumber, type EntityType } from "@/lib/validators";
import { ENTITY_TYPES, FIELD_LABELS, fieldIssue, SLOT_INFO, type DocumentSlot, type FieldKey, type RulesForForm, type WizardValues } from "@/lib/vendor/form";
import type { FixTarget, FixView } from "@/lib/vendor/fix";
import type { QualityThresholds } from "@/lib/vendor/image-quality";
import { stageFixUploadAction, submitFixesAction } from "./actions";
import { newIdempotencyKey } from "../apply/wizard";

const tid = (t: FixTarget) => (t.kind === "field" ? t.key : `doc:${t.slot}`);

/**
 * "What to fix": only the items the checks asked for are shown and editable; everything else stays
 * locked and is carried over. Each item's "Fix" opens just that field or document slot.
 */
export function FixForm({ view, ownerId, open, rules, thresholds }: { view: FixView; ownerId: string; open: string | null; rules: RulesForForm; thresholds: QualityThresholds }) {
  const router = useRouter();
  const allTargets: FixTarget[] = [
    ...view.items.map((i) => i.target).filter((t): t is FixTarget => !!t),
    // Allowed by the checks but merged into another item's wording (one item per target).
    ...view.allowedFields.filter((k) => !view.items.some((i) => i.target?.kind === "field" && i.target.key === k)).map((key) => ({ kind: "field" as const, key })),
    ...view.allowedSlots.filter((s) => !view.items.some((i) => i.target?.kind === "slot" && i.target.slot === s)).map((slot) => ({ kind: "slot" as const, slot })),
  ];
  const [opened, setOpened] = useState<Set<string>>(() => new Set(open && allTargets.some((t) => tid(t) === open) ? [open] : allTargets.length === 1 ? [tid(allTargets[0])] : []));
  const [values, setValues] = useState<WizardValues>(view.values);
  const [account, setAccount] = useState({ number: "", confirm: "" });
  const [staged, setStaged] = useState<Partial<Record<DocumentSlot, SlotDoc & { path: string }>>>({});
  const [busy, setBusy] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; issues: { key: string; error: string }[] } | null>(null);
  const [idempotencyKey] = useState(newIdempotencyKey);

  const changedFields = view.allowedFields.filter((k) => k !== "bank.account_number" && (values[k] ?? "") !== (view.values[k] ?? ""));
  const accountTyped = !!(account.number || account.confirm);
  const done = (t: FixTarget) => (t.kind === "slot" ? !!staged[t.slot] : t.key === "bank.account_number" ? validateAccountNumber(account.number, account.confirm).ok : changedFields.includes(t.key));
  const nothingChanged = !changedFields.length && !accountTyped && !Object.keys(staged).length;

  const toggle = (id: string) => {
    setOpened((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    setTimeout(() => document.getElementById(fieldId(id))?.focus(), 50);
  };

  function editor(t: FixTarget) {
    if (t.kind === "slot") {
      const current = view.documents.find((d) => d.slot === t.slot);
      return (
        <DocumentSlotCard
          slot={t.slot}
          required
          doc={staged[t.slot] ?? null}
          ownerId={ownerId}
          folder={view.submissionId}
          thresholds={thresholds}
          onBusy={(b) => setBusy((n) => Math.max(0, n + (b ? 1 : -1)))}
          onUploaded={async (path) => {
            const r = await stageFixUploadAction({ slot: t.slot, path });
            if (!r.ok) return r;
            setStaged((s) => ({ ...s, [t.slot]: { path: r.staged.path, fileName: r.staged.fileName, pageCount: r.staged.pageCount, quality: r.staged.quality, note: current ? `Replaces ${current.fileName}.` : null } }));
            return { ok: true };
          }}
          onRemove={async () => setStaged((s) => ({ ...s, [t.slot]: undefined }))}
        />
      );
    }
    const k = t.key;
    const issue = k === "bank.account_number" ? fieldIssue(k, values, rules, { ...account, savedLast4: null }) : (values[k] ?? "") !== (view.values[k] ?? "") ? fieldIssue(k, values, rules) : {};
    const set = (v: string) => setValues((p) => ({ ...p, [k]: v }));
    const common = { name: k, value: values[k] ?? "", onChange: set, invalid: !!issue.error };
    if (k === "bank.account_number") {
      return <AccountInputs number={account.number} confirm={account.confirm} onNumber={(v) => setAccount((a) => ({ ...a, number: v }))} onConfirm={(v) => setAccount((a) => ({ ...a, confirm: v }))} savedLast4={null} issue={issue} />;
    }
    const input =
      k === "gstin" ? <GstinInput {...common} /> :
      k === "pan" ? <PanInput {...common} /> :
      k === "bank.ifsc" ? <IfscInput {...common} confirmed={false} onConfirm={() => {}} /> :
      k === "pincode" ? <PincodeInput {...common} onLookup={() => {}} /> :
      k === "contact_phone" ? <PhoneInput {...common} /> :
      k === "entity_type" ? <SelectInput {...common} placeholder="Choose…" options={ENTITY_TYPES.map((e) => ({ value: e, label: ENTITY_LABELS[e as EntityType] }))} /> :
      k === "state" ? <SelectInput {...common} placeholder="Choose your state…" options={STATES.map((s) => ({ value: s.name, label: s.name }))} /> :
      <TextInput {...common} />;
    return (
      <Field name={k} label={FIELD_LABELS[k]} required issue={issue} hint={view.values[k] ? <>You entered: <span className="font-mono">{view.values[k]}</span></> : undefined}>
        {input}
      </Field>
    );
  }

  async function resubmit() {
    if (submitting || busy) return;
    setSubmitting(true);
    setError(null);
    const r = await submitFixesAction({
      values: Object.fromEntries(changedFields.map((k) => [k, k === "gstin" || k === "pan" || k === "bank.ifsc" ? sanitizeId(values[k]) : values[k] ?? ""])),
      account: accountTyped ? account : undefined,
      staged: Object.entries(staged).filter(([, v]) => v).map(([slot, v]) => ({ slot: slot as DocumentSlot, path: v!.path })),
      idempotencyKey,
    });
    if (r.ok) {
      router.push("/vendor?resubmitted=1");
      return;
    }
    setSubmitting(false);
    setError({ message: r.error, issues: r.issues ?? [] });
    if (r.issues?.[0]) {
      setOpened((s) => new Set(s).add(r.issues![0].key));
      setTimeout(() => document.getElementById(fieldId(r.issues![0].key))?.focus(), 50);
    }
  }

  const labelOf = (t: FixTarget) => (t.kind === "slot" ? SLOT_INFO[t.slot].label : FIELD_LABELS[t.key]);
  const extra = allTargets.slice(view.items.filter((i) => i.target).length);

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">What to fix</h1>
        <p className="text-sm text-muted-foreground">
          Change only these items — everything else on your application is saved and stays as it is. When you resubmit, we run all the checks again.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{view.subject ?? "Items to fix"}</CardTitle>
          <CardDescription>
            {view.items.length} item{view.items.length === 1 ? "" : "s"} · application version {view.version}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-4">
            {view.items.map((item, n) => {
              const t = item.target;
              const id = t ? tid(t) : item.id;
              return (
                <li key={item.id} className="grid gap-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className="font-medium">{n + 1}.</span>
                    <p className="flex-1">{item.message}</p>
                    {t ? (
                      <div className="flex items-center gap-2">
                        {done(t) && <span className="text-sm text-emerald-700 dark:text-emerald-400">✔ Changed</span>}
                        <Button type="button" size="sm" variant={opened.has(id) ? "outline" : "default"} aria-expanded={opened.has(id)} aria-controls={`edit-${id}`} onClick={() => toggle(id)}>
                          {opened.has(id) ? "Close" : `Fix ${labelOf(t).toLowerCase()}`}
                        </Button>
                      </div>
                    ) : (
                      <span className="text-sm text-muted-foreground">Our team will contact you about this.</span>
                    )}
                  </div>
                  {t && opened.has(id) && <div id={`edit-${id}`}>{editor(t)}</div>}
                </li>
              );
            })}
          </ol>
          {extra.length > 0 && (
            <div className="mt-4 grid gap-3">
              <p className="text-sm text-muted-foreground">Related items you may also change:</p>
              {extra.map((t) => (
                <div key={tid(t)} className="grid gap-2 rounded-lg border p-3">
                  <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={() => toggle(tid(t))}>
                    {opened.has(tid(t)) ? "Close" : `Change ${labelOf(t).toLowerCase()}`}
                  </Button>
                  {opened.has(tid(t)) && editor(t)}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {error && (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <p className="text-destructive">✖ {error.message}</p>
          {error.issues.length > 0 && <ul className="mt-1 list-disc pl-5">{error.issues.map((i) => <li key={i.key}>{FIELD_LABELS[i.key as FieldKey] ?? i.key}: {i.error}</li>)}</ul>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => void resubmit()} disabled={submitting || busy > 0 || nothingChanged}>
          {submitting ? "Resubmitting…" : busy ? "Waiting for uploads…" : "Resubmit for checking"}
        </Button>
        <span className="text-sm text-muted-foreground">{nothingChanged ? "Fix at least one item to resubmit." : "Automated checks usually take under a minute."}</span>
      </div>
    </div>
  );
}
