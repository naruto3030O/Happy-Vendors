"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { DocumentSlotCard, type SlotDoc } from "@/components/vendor/document-slot";
import { AccountInputs, ErrorText, Field, fieldId, GstinInput, IfscInput, PanInput, PhoneInput, PincodeInput, SelectInput, TextInput } from "@/components/vendor/fields";
import { DemoBox, useBottomBarSpace } from "@/components/hv/dev-mode";
import { WorkingModal } from "@/components/hv/modal";
import { SLOT_CARD } from "@/components/hv/brand";
import { btn, linkText, PageTitle, TextButton } from "@/components/hv/ui";
import { ENTITY_LABELS, sanitizeId, STATES, validateAccountNumber, type EntityType } from "@/lib/validators";
import { ENTITY_TYPES, FIELD_LABELS, fieldIssue, type DocumentSlot, type FieldKey, type RulesForForm, type WizardValues } from "@/lib/vendor/form";
import type { FixTarget, FixView } from "@/lib/vendor/fix";
import type { QualityThresholds } from "@/lib/vendor/image-quality";
import { cn } from "@/lib/utils";
import { stageFixUploadAction, stageSampleFixesAction, submitFixesAction } from "./actions";
import { newIdempotencyKey } from "../apply/wizard";

const tid = (t: FixTarget) => (t.kind === "field" ? t.key : `doc:${t.slot}`);
/** "GSTIN" stays, "Bank account number" → "bank account number". */
const midSentence = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/**
 * "What to fix": only the items the checks asked for are shown and editable; everything else stays
 * locked and is carried over. Each item's "Fix" opens just that field or document slot.
 */
export function FixForm({ view, ownerId, open, rules, thresholds }: { view: FixView; ownerId: string; open: string | null; rules: RulesForForm; thresholds: QualityThresholds }) {
  const router = useRouter();
  const itemTargets = view.items.flatMap((i) => [i.target, i.secondary]).filter((t): t is FixTarget => !!t);
  const used = new Set(itemTargets.map(tid));
  // Allowed by the checks but merged into another item's wording (one item per target).
  const extra: FixTarget[] = [
    ...view.allowedFields.map((key) => ({ kind: "field" as const, key })),
    ...view.allowedSlots.map((slot) => ({ kind: "slot" as const, slot })),
  ].filter((t) => !used.has(tid(t)));
  const allTargets: FixTarget[] = [...itemTargets, ...extra];
  // Progress counts each item once: done when its field or its replacement document is done.
  const units = [...view.items.filter((i) => i.target).map((i) => [i.target!, i.secondary].filter((t): t is FixTarget => !!t)), ...extra.map((t) => [t])];
  const [opened, setOpened] = useState<Set<string>>(() => new Set(open && allTargets.some((t) => tid(t) === open) ? [open] : allTargets.length === 1 ? [tid(allTargets[0])] : []));
  const [values, setValues] = useState<WizardValues>(view.values);
  const [account, setAccount] = useState({ number: "", confirm: "" });
  const [staged, setStaged] = useState<Partial<Record<DocumentSlot, SlotDoc & { path: string }>>>({});
  const [busy, setBusy] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<{ message: string; issues: { key: string; error: string }[] } | null>(null);
  const [idempotencyKey] = useState(newIdempotencyKey);
  // The test case loaded on the application form in this browser (dev mode), for its corrected files.
  const [demo, setDemo] = useState<{ fixture: string | null; busy: boolean; note: string | null }>(() => {
    let fixture: string | null = null;
    try {
      fixture = typeof window === "undefined" ? null : localStorage.getItem("hv-demo-fixture");
    } catch {
      // no storage: the demo shortcut just isn't offered
    }
    return { fixture, busy: false, note: null };
  });
  useBottomBarSpace(112);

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
      <div className="max-w-[47.5rem]">
        <Field name={k} label={FIELD_LABELS[k]} required issue={issue} hint={view.values[k] ? <>You entered: <span className="font-mono">{view.values[k]}</span></> : undefined}>
          {input}
        </Field>
      </div>
    );
  }

  async function resubmit() {
    if (progress !== null || busy) return;
    setError(null);
    setProgress(8);
    const tick = setInterval(() => setProgress((p) => (p === null ? p : Math.min(88, p + (88 - p) * 0.12))), 300);
    const r = await submitFixesAction({
      values: Object.fromEntries(changedFields.map((k) => [k, k === "gstin" || k === "pan" || k === "bank.ifsc" ? sanitizeId(values[k]) : values[k] ?? ""])),
      account: accountTyped ? account : undefined,
      staged: Object.entries(staged).filter(([, v]) => v).map(([slot, v]) => ({ slot: slot as DocumentSlot, path: v!.path })),
      idempotencyKey,
    });
    clearInterval(tick);
    if (r.ok) {
      setProgress(100);
      await new Promise((res) => setTimeout(res, 450));
      router.push("/vendor/application?resubmitted=1");
      return;
    }
    setProgress(null);
    setError({ message: r.error, issues: r.issues ?? [] });
    if (r.issues?.[0]) {
      setOpened((s) => new Set(s).add(r.issues![0].key));
      setTimeout(() => document.getElementById(fieldId(r.issues![0].key))?.focus(), 50);
    }
  }

  async function applySampleFixes() {
    if (!demo.fixture) return;
    setDemo((d) => ({ ...d, busy: true, note: null }));
    const r = await stageSampleFixesAction(demo.fixture);
    if (!r.ok) return setDemo((d) => ({ ...d, busy: false, note: r.error }));
    setStaged((s) => ({ ...s, ...Object.fromEntries(r.staged.map((x) => [x.slot, { path: x.path, fileName: x.fileName, pageCount: x.pageCount, quality: x.quality, note: "From the test case." }])) }));
    setOpened((o) => new Set([...o, ...r.staged.map((x) => `doc:${x.slot}`)]));
    setDemo((d) => ({ ...d, busy: false, note: `Staged ${r.staged.length} corrected document${r.staged.length === 1 ? "" : "s"} from ${d.fixture}.` }));
  }

  const labelOf = (t: FixTarget) => (t.kind === "slot" ? SLOT_CARD[t.slot].title : FIELD_LABELS[t.key]);

  return (
    <div className="grid gap-10 pb-[12.5rem] md:gap-12">
      <PageTitle green="fix" sub="Change only these items — everything else on your application is saved and stays as it is. When you resubmit, we run all the checks again.">
        What to
      </PageTitle>

      <DemoBox title="use the test case’s corrected documents">
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" disabled={!demo.fixture || demo.busy} onClick={() => void applySampleFixes()} className={btn("dark", "md")}>
            {demo.busy ? "Loading…" : demo.fixture ? `Upload the fixes from ${demo.fixture}` : "No test case loaded in this browser"}
          </button>
          {demo.note && <p className="text-base text-[#3F3F3F]" role="status">{demo.note}</p>}
        </div>
      </DemoBox>

      <section aria-labelledby="fix-list-h" className="grid gap-6">
        <div className="grid gap-2">
          <h2 id="fix-list-h" className="text-xl font-medium text-ink md:text-2xl">
            {view.subject ?? "Items to fix"}
          </h2>
          <p className="text-base text-soft">Version {view.version}</p>
        </div>
        <ol className="grid gap-8">
          {view.items.map((item, n) => {
            const t = item.target;
            const id = t ? tid(t) : item.id;
            const s = item.secondary;
            const sid = s ? tid(s) : null;
            // Heading → explanation → field → "Or replace the …" right under it; more space between items.
            return (
              <li key={item.id} className="grid gap-4 rounded-[1.75rem] bg-lilac px-5 py-6 md:rounded-[2.25rem] md:px-10 md:py-8">
                <div className="grid gap-2">
                  <h3 className="flex flex-wrap items-baseline gap-x-3 text-lg font-medium text-ink md:text-xl">
                    <span className="font-semibold">{n + 1}.</span>
                    {item.label}
                    {t && (done(t) || (s && done(s))) && (
                      <span className="inline-flex items-center gap-1 text-base font-normal text-link">
                        <Check aria-hidden className="size-5" /> Changed
                      </span>
                    )}
                  </h3>
                  <p className="text-base text-ink/85 md:text-lg">{item.message}</p>
                </div>
                {t ? (
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <TextButton aria-expanded={opened.has(id)} aria-controls={`edit-${id}`} onClick={() => toggle(id)}>
                      {opened.has(id) ? "Close" : `Fix ${midSentence(labelOf(t))}`}
                    </TextButton>
                    {item.help && (
                      <Link href="/vendor/help" className={linkText}>
                        Get help
                      </Link>
                    )}
                  </div>
                ) : (
                  <p className="text-base text-soft">Our team will contact you about this.</p>
                )}
                {(t && opened.has(id)) || (s && sid) ? (
                  <div className="grid gap-3">
                    {t && opened.has(id) && (
                      <div id={`edit-${id}`} className={cn(t.kind === "slot" && "max-w-[51.25rem]")}>
                        {editor(t)}
                      </div>
                    )}
                    {s && sid && (
                      <>
                        <TextButton className="justify-self-start text-base md:text-lg" aria-expanded={opened.has(sid)} aria-controls={`edit-${sid}`} onClick={() => toggle(sid)}>
                          {opened.has(sid) ? "Close" : item.secondaryLabel}
                        </TextButton>
                        {opened.has(sid) && (
                          <div id={`edit-${sid}`} className={cn(s.kind === "slot" && "max-w-[51.25rem]")}>
                            {editor(s)}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        {extra.length > 0 && (
          <div className="grid gap-4">
            <p className="text-base text-soft md:text-lg">Related items you may also change:</p>
            {extra.map((t) => (
              <div key={tid(t)} className="grid gap-5 rounded-[1.75rem] bg-lilac px-5 py-5 md:px-10">
                <TextButton className="justify-self-start text-base md:text-lg" onClick={() => toggle(tid(t))}>
                  {opened.has(tid(t)) ? "Close" : `Change ${labelOf(t).toLowerCase()}`}
                </TextButton>
                {opened.has(tid(t)) && editor(t)}
              </div>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div role="alert" className="grid gap-1">
          <ErrorText>{error.message}</ErrorText>
          {error.issues.length > 0 && (
            <ul className="grid gap-1 pl-6 text-sm md:text-base">
              {error.issues.map((i) => (
                <li key={i.key}>{FIELD_LABELS[i.key as FieldKey] ?? i.key}: {i.error}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 bg-white">
        <div aria-hidden className="h-3 bg-track">
          <div className="h-full bg-brand" style={{ width: `${Math.round((units.filter((u) => u.some(done)).length / Math.max(1, units.length)) * 100)}%` }} />
        </div>
        <div className="mx-auto flex max-w-[111rem] flex-wrap items-center justify-end gap-4 px-4 py-4 md:gap-7 md:px-16">
          <p className="mr-auto text-sm text-soft md:text-base">{nothingChanged ? "Fix at least one item to resubmit." : "Automated checks usually take under a minute."}</p>
          <button type="button" onClick={() => router.push("/vendor/application")} className={btn("outline", "lg", "h-14 w-36 border-[#9A9A9A] text-lg md:h-16 md:w-44 md:text-xl")}>
            Back
          </button>
          <button type="button" onClick={() => void resubmit()} disabled={progress !== null || busy > 0 || nothingChanged} className={btn("dark", "lg", "h-14 min-w-44 text-lg md:h-16 md:min-w-[18.125rem] md:text-xl")}>
            {busy ? "Waiting for uploads…" : "Resubmit"}
          </button>
        </div>
      </div>

      <WorkingModal open={progress !== null} image="/brand/robot-handoff.webp" title="Resubmitting your" green="application" text="This may take a few seconds, stay tuned…" progress={progress} />
    </div>
  );
}
