"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AccountInputs, Field, fieldId, GstinInput, IfscInput, PanInput, PhoneInput, PincodeInput, SelectInput, TextInput } from "@/components/vendor/fields";
import { DocumentSlotCard, type SlotDoc } from "@/components/vendor/document-slot";
import { ENTITY_LABELS, findState, sanitizeId, STATES, validateAccountNumber, validateGstin, type EntityType } from "@/lib/validators";
import {
  DOCUMENT_SLOTS,
  ENTITY_TYPES,
  FIELD_LABELS,
  fieldIssue,
  inrInWords,
  requiredDocuments,
  requiredFields,
  SLOT_INFO,
  STEPS,
  stepErrors,
  stepOfField,
  type DocumentSlot,
  type FieldKey,
  type RulesForForm,
  type StepKey,
  type WizardValues,
} from "@/lib/vendor/form";
import type { Draft, DraftDocument } from "@/lib/vendor/draft";
import type { QualityThresholds } from "@/lib/vendor/image-quality";
import { applicableSuggestions, type PrefillResult } from "@/lib/vendor/prefill";
import { attachDocumentAction, loadSampleAction, readDocumentAction, removeDocumentAction, saveDraftAction, submitApplicationAction } from "./actions";

const SOURCE_LABEL: Record<DocumentSlot, string> = {
  gst_certificate: "GST certificate",
  pan_card: "PAN card",
  cancelled_cheque: "cancelled cheque",
  incorporation_certificate: "certificate of incorporation",
  msme_certificate: "Udyam certificate",
  other: "document",
};
const CATEGORIES = ["Logistics", "Raw materials", "Packaging", "Electricals", "IT services", "Food and catering", "Office supplies", "Facilities", "Professional services", "Other"];

type SaveState = { kind: "idle" | "saving" | "saved" | "error"; at?: string; message?: string };
type DocState = SlotDoc & { id: string };

function toSlotDoc(d: DraftDocument, note?: string | null): DocState {
  return { id: d.id, fileName: d.fileName, pageCount: d.pageCount, quality: d.quality, warning: d.prefill?.wrongSlot ?? null, note: note ?? null };
}
export function newIdempotencyKey() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

export function ApplicationWizard({
  draft,
  ownerId,
  rules,
  thresholds,
  demoMode,
  samples,
}: {
  draft: Draft;
  ownerId: string;
  rules: RulesForForm;
  thresholds: QualityThresholds;
  demoMode: boolean;
  samples: { id: string; title: string }[];
}) {
  const router = useRouter();
  const [values, setValues] = useState<WizardValues>(draft.values);
  const [prefilledFrom, setPrefilledFrom] = useState(draft.prefilledFrom);
  const [panFromGstin, setPanFromGstin] = useState(false);
  const [account, setAccount] = useState({ number: "", confirm: "" });
  const [savedLast4, setSavedLast4] = useState(draft.accountLast4);
  const [ifscConfirmed, setIfscConfirmed] = useState<string | null>(draft.ifscConfirmed);
  const [ifscFound, setIfscFound] = useState(false);
  const [docs, setDocs] = useState<Partial<Record<DocumentSlot, DocState>>>(() => Object.fromEntries(draft.documents.map((d) => [d.slot, toSlotDoc(d)])));
  const [cheque, setCheque] = useState<{ last4: string | null; bank: string | null }>(() => {
    const p = draft.documents.find((d) => d.slot === "cancelled_cheque")?.prefill;
    return { last4: p?.chequeAccountLast4 ?? null, bank: p?.chequeBank ?? null };
  });
  const [step, setStep] = useState<StepKey>("company");
  const [attempted, setAttempted] = useState<Set<StepKey>>(new Set());
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [save, setSave] = useState<SaveState>(draft.savedAt ? { kind: "saved", at: draft.savedAt } : { kind: "idle" });
  const [busySlots, setBusySlots] = useState<Set<DocumentSlot>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{ message: string; issues: { key: string; error: string }[] } | null>(null);
  const [sampleFiles, setSampleFiles] = useState<{ slot: string; path: string }[] | null>(null);
  const [acceptMissing, setAcceptMissing] = useState(false);
  const [idempotencyKey] = useState(newIdempotencyKey); // one per page load: a double click submits once

  const accountInput = { number: account.number, confirm: account.confirm, savedLast4 };
  const required = useMemo(() => new Set(requiredFields(rules, values.entity_type)), [rules, values.entity_type]);
  const requiredDocs = useMemo(() => new Set(requiredDocuments(rules, values.entity_type)), [rules, values.entity_type]);

  // ── autosave (debounced). The account number is saved only once typed twice and matching.
  const latest = useRef({ values, prefilledFrom, ifscConfirmed });
  useEffect(() => {
    latest.current = { values, prefilledFrom, ifscConfirmed };
  }, [values, prefilledFrom, ifscConfirmed]);
  const first = useRef(true);
  const doSave = useCallback(async (withAccount?: { number: string; confirm: string }) => {
    setSave({ kind: "saving" });
    const r = await saveDraftAction({ ...latest.current, account: withAccount });
    if (r.ok) {
      setSave({ kind: "saved", at: r.savedAt });
      if (withAccount) {
        setSavedLast4(r.accountLast4);
        setAccount({ number: "", confirm: "" });
      }
      return true;
    }
    setSave({ kind: "error", message: typeof navigator !== "undefined" && !navigator.onLine ? "You're offline — we'll save when you're back." : r.error });
    return false;
  }, []);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void doSave(), 1200);
    return () => clearTimeout(t);
  }, [values, prefilledFrom, ifscConfirmed, doSave]);
  // Retry a failed save every 5 s (and when the browser comes back online).
  useEffect(() => {
    if (save.kind !== "error") return;
    const t = setTimeout(() => void doSave(), 5000);
    const on = () => void doSave();
    window.addEventListener("online", on);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", on);
    };
  }, [save.kind, doSave]);
  useEffect(() => {
    const ok = validateAccountNumber(account.number, account.confirm).ok;
    if (!ok) return;
    const t = setTimeout(() => void doSave(account), 1200);
    return () => clearTimeout(t);
  }, [account, doSave]);

  // ── editing
  const set = (key: FieldKey, v: string) => {
    setValues((prev) => {
      const next = { ...prev, [key]: v };
      // Auto-fill PAN from GSTIN (characters 3–12) while PAN is empty or was auto-filled.
      if (key === "gstin" && validateGstin(v).ok && (!prev.pan || panFromGstin)) {
        next.pan = sanitizeId(v).slice(2, 12);
        setPanFromGstin(true);
      }
      return next;
    });
    if (key === "pan") setPanFromGstin(false);
    if (prefilledFrom[key]) setPrefilledFrom((p) => ({ ...p, [key]: undefined }));
    if (key === "bank.ifsc") setIfscConfirmed(null);
  };
  const confirmSource = (key: FieldKey) => setPrefilledFrom((p) => ({ ...p, [key]: undefined }));

  const applyPrefill = (slot: DocumentSlot, p: PrefillResult) => {
    const apply = applicableSuggestions(p.suggestions, slot, latest.current.values, latest.current.prefilledFrom);
    if (apply.length) {
      setValues((prev) => ({ ...prev, ...Object.fromEntries(apply.map((s) => [s.key, s.value])) }));
      setPrefilledFrom((prev) => ({ ...prev, ...Object.fromEntries(apply.map((s) => [s.key, slot])) }));
      if (apply.some((s) => s.key === "pan")) setPanFromGstin(false);
    }
    if (slot === "cancelled_cheque") setCheque({ last4: p.chequeAccountLast4, bank: p.chequeBank });
    return apply.length;
  };

  const onUploaded = (slot: DocumentSlot) => async (path: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const r = await attachDocumentAction({ slot, path });
    if (!r.ok) return r;
    setDocs((d) => ({ ...d, [slot]: toSlotDoc(r.doc, r.doc.quality.ok ? "Reading your document…" : "Not read automatically — the photo isn't clear enough. You can still submit it, or retake it.") }));
    if (r.doc.quality.ok) {
      void readDocumentAction(r.doc.id).then((res) => {
        let note: string;
        let warning: string | null = null;
        if (!res.ok) note = res.error;
        else if (res.error) note = res.error;
        else if (res.skipped) note = "Not read automatically — the photo isn't clear enough.";
        else if (!res.prefill) note = "";
        else if (res.prefill.wrongSlot) {
          warning = res.prefill.wrongSlot;
          note = "";
        } else {
          const n = applyPrefill(slot, res.prefill);
          note = n ? `✦ Filled ${n} field${n === 1 ? "" : "s"} from this document — please check them.` : "Read — nothing new to fill in.";
        }
        setDocs((d) => (d[slot]?.id === r.doc.id ? { ...d, [slot]: { ...d[slot]!, note, warning } } : d));
      });
    }
    return { ok: true };
  };
  const onRemove = (slot: DocumentSlot) => async () => {
    const r = await removeDocumentAction(slot);
    if (r.ok) setDocs((d) => ({ ...d, [slot]: undefined }));
  };
  const onBusy = (slot: DocumentSlot) => (b: boolean) =>
    setBusySlots((s) => {
      const n = new Set(s);
      if (b) n.add(slot);
      else n.delete(slot);
      return n;
    });

  const missingDocs = [...requiredDocs]
    .filter((slot) => !docs[slot as DocumentSlot])
    .map((slot) => ({ key: `doc:${slot}`, error: `${SLOT_INFO[slot as DocumentSlot].label} not uploaded yet.` }));

  // ── validation + navigation
  const issueFor = (key: FieldKey) => {
    const i = fieldIssue(key, values, rules, accountInput);
    const showError = attempted.has(stepOfField(key)) || touched.has(key);
    if (key === "bank.ifsc" && !i.error && ifscFound && ifscConfirmed !== sanitizeId(values["bank.ifsc"]) && showError) return { error: "Please confirm your bank and branch below." };
    return showError ? i : { warning: i.warning, hint: i.hint };
  };
  const errorsFor = (s: StepKey): { key: string; error: string }[] => {
    // Missing documents never block moving on: on Review the vendor either uploads them or says
    // they'll send them later (the checks then ask for each one — E5).
    if (s === "documents") return [];
    if (s === "review") return STEPS.filter((x) => x.key !== "review").flatMap((x) => errorsFor(x.key));
    const e = stepErrors(s, values, rules, accountInput);
    if (s === "bank") {
      if (ifscFound && !e.some((x) => x.key === "bank.ifsc") && ifscConfirmed !== sanitizeId(values["bank.ifsc"])) e.push({ key: "bank.ifsc", error: "Please confirm your bank and branch." });
    }
    return e;
  };
  const focusField = (key: string) =>
    setTimeout(() => {
      const el = document.getElementById(fieldId(key));
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
    }, 50);
  const goTo = (s: StepKey, focus?: string) => {
    setStep(s);
    if (focus) focusField(focus);
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const idx = STEPS.findIndex((s) => s.key === step);
  const next = () => {
    const errs = errorsFor(step);
    setAttempted((a) => new Set(a).add(step));
    if (errs.length) return focusField(errs[0].key);
    goTo(STEPS[idx + 1].key);
  };

  async function submit() {
    if (submitting) return;
    const errs = errorsFor("review");
    setAttempted(new Set(STEPS.map((s) => s.key)));
    if (errs.length) {
      setSubmitError({ message: "A few things still need your attention:", issues: errs });
      return;
    }
    if (missingDocs.length && !acceptMissing) {
      setSubmitError({ message: "Upload the missing documents, or tick “Submit without them” below.", issues: missingDocs });
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    const typedAccount = validateAccountNumber(account.number, account.confirm).ok ? account : undefined;
    if (!(await doSave(typedAccount))) {
      setSubmitting(false);
      setSubmitError({ message: "We couldn't save your latest changes. Check your connection and try again.", issues: [] });
      return;
    }
    const r = await submitApplicationAction(idempotencyKey, missingDocs.length > 0 && acceptMissing);
    if (r.ok) {
      router.push("/vendor?submitted=1");
      return;
    }
    setSubmitting(false);
    setSubmitError({ message: r.error, issues: r.issues ?? [] });
    if (r.issues?.[0]) goTo(r.issues[0].key.startsWith("doc:") ? "documents" : stepOfField(r.issues[0].key), r.issues[0].key);
  }

  async function loadSample(id: string) {
    if (!id) return;
    const r = await loadSampleAction(id);
    if (!r.ok) return;
    setValues(r.values);
    setPrefilledFrom({});
    setPanFromGstin(false);
    setAccount({ number: r.accountNumber, confirm: r.accountNumber });
    setSampleFiles(r.files);
  }

  // ── rendering helpers
  const field = (key: FieldKey, input: ReactNode, opts: { hint?: ReactNode; source?: string | null } = {}) => (
    <div onBlurCapture={() => setTouched((t) => (t.has(key) ? t : new Set(t).add(key)))}>
      <Field
        name={key}
        label={FIELD_LABELS[key]}
        required={required.has(key)}
        issue={issueFor(key)}
        hint={opts.hint}
        source={opts.source !== undefined ? opts.source : prefilledFrom[key] ? SOURCE_LABEL[prefilledFrom[key]!] : null}
        onConfirmSource={() => (key === "pan" && panFromGstin ? setPanFromGstin(false) : confirmSource(key))}
      >
        {input}
      </Field>
    </div>
  );
  const text = (key: FieldKey, extra: Partial<Omit<Parameters<typeof TextInput>[0], "name" | "value" | "onChange">> = {}) => (
    <TextInput name={key} value={values[key] ?? ""} onChange={(v) => set(key, v)} invalid={!!issueFor(key).error} {...extra} />
  );
  const slotCard = (slot: DocumentSlot) => (
    <DocumentSlotCard
      key={slot}
      slot={slot}
      required={requiredDocs.has(slot)}
      doc={docs[slot] ?? null}
      ownerId={ownerId}
      folder={draft.submissionId}
      thresholds={thresholds}
      onUploaded={onUploaded(slot)}
      onRemove={onRemove(slot)}
      onBusy={onBusy(slot)}
      highlight={attempted.has("documents") && requiredDocs.has(slot) && !docs[slot]}
    />
  );

  const stepErrorsShown = attempted.has(step) ? errorsFor(step) : [];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Your supplier application</h1>
          <p className="text-sm text-muted-foreground">Saved as you type — you can stop and continue later on any device.</p>
        </div>
        <p className="ml-auto text-sm" role="status" aria-live="polite">
          {save.kind === "saving" && <span className="text-muted-foreground">Saving…</span>}
          {save.kind === "saved" && save.at && <span className="text-emerald-700 dark:text-emerald-400">✔ Saved {istTime(save.at)}</span>}
          {save.kind === "error" && <span className="text-destructive">⚠ {save.message}</span>}
        </p>
      </div>

      {draft.invite && (
        <p role="status" className="rounded-lg border border-sky-600/40 bg-sky-500/10 p-3 text-sm">
          ✉ {draft.invite.requester} invited {draft.invite.company} — needed by {new Date(`${draft.invite.needed_by}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}. We filled in your company name and contact email from the invite; please check them.
        </p>
      )}

      {demoMode && (
        <div className="rounded-lg border border-dashed border-amber-600/60 bg-amber-500/5 p-3 text-sm">
          <label className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Demo:</span> fill the typed fields from a test case
            <select className="h-8 rounded-md border bg-transparent px-2" defaultValue="" onChange={(e) => void loadSample(e.target.value)}>
              <option value="">Choose…</option>
              {samples.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} — {s.title}
                </option>
              ))}
            </select>
          </label>
          {sampleFiles && (
            <p className="mt-2 text-xs text-muted-foreground">
              Then upload: {sampleFiles.length ? sampleFiles.map((f) => <code key={f.slot} className="mr-2">{f.slot}: {f.path}</code>) : "no documents (this case is caught from the form alone)"}
            </p>
          )}
        </div>
      )}

      <nav aria-label="Application steps">
        <ol className="flex flex-wrap gap-2 text-sm">
          {STEPS.map((s, i) => {
            const bad = attempted.has(s.key) && s.key !== "review" && errorsFor(s.key).length > 0;
            return (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => goTo(s.key)}
                  aria-current={s.key === step ? "step" : undefined}
                  className={`rounded-full border px-3 py-1 ${s.key === step ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                >
                  {i + 1}. {s.label}
                  {bad && <span className="sr-only"> (needs attention)</span>}
                  {bad && <span aria-hidden> ⚠</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {step === "documents" && attempted.has("documents") && missingDocs.length > 0 && (
        <p role="status" className="rounded-md border border-amber-600/50 bg-amber-500/10 p-2 text-sm">
          ▲ Still to upload: {missingDocs.map((m) => SLOT_INFO[m.key.slice(4) as DocumentSlot].label).join(", ")}. You can carry on and decide on the Review step.
        </p>
      )}

      {stepErrorsShown.length > 0 && step !== "review" && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive">
          ✖ {stepErrorsShown.length} thing{stepErrorsShown.length === 1 ? "" : "s"} to fix on this step before you continue.
        </p>
      )}

      {step === "company" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Save typing: upload your documents first</CardTitle>
              <CardDescription>Upload your GST certificate and a cancelled cheque — we read them and fill in the form. You check and confirm every value.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2">
              {slotCard("gst_certificate")}
              {slotCard("cancelled_cheque")}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Company</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">{field("legal_name", text("legal_name", { autoComplete: "organization" }), { hint: "Exactly as on your GST certificate." })}</div>
              {field("trade_name", text("trade_name"))}
              {field(
                "entity_type",
                <SelectInput name="entity_type" value={values.entity_type ?? ""} onChange={(v) => set("entity_type", v)} invalid={!!issueFor("entity_type").error} placeholder="Choose…" options={ENTITY_TYPES.map((t) => ({ value: t, label: ENTITY_LABELS[t as EntityType] }))} />,
              )}
              {(required.has("cin_or_llpin") || values.cin_or_llpin) && field("cin_or_llpin", text("cin_or_llpin", { placeholder: values.entity_type === "llp" ? "AAB-1234" : "U51909DL2016PTC301245" }), { hint: values.entity_type === "llp" ? "Your LLPIN, e.g. AAB-1234." : "21 characters, on your certificate of incorporation." })}
              <div className="md:col-span-2">{field("address_line", text("address_line", { autoComplete: "street-address" }))}</div>
              {field(
                "pincode",
                <PincodeInput
                  name="pincode"
                  value={values.pincode ?? ""}
                  onChange={(v) => set("pincode", v)}
                  invalid={!!issueFor("pincode").error}
                  onLookup={(r) => {
                    if (!r) return;
                    setValues((prev) => ({ ...prev, city: prev.city || r.city, state: prev.state || findState(r.state)?.name || r.state }));
                  }}
                />,
              )}
              {field("city", text("city", { autoComplete: "address-level2" }))}
              {field(
                "state",
                <SelectInput name="state" value={findState(values.state)?.name ?? values.state ?? ""} onChange={(v) => set("state", v)} invalid={!!issueFor("state").error} placeholder="Choose your state…" options={STATES.map((s) => ({ value: s.name, label: s.name }))} />,
              )}
              {field("contact_name", text("contact_name", { autoComplete: "name" }))}
              {field("contact_email", text("contact_email", { type: "email", inputMode: "email", autoComplete: "email" }), { hint: "Use your company email address if you have one." })}
              {field("contact_phone", <PhoneInput name="contact_phone" value={values.contact_phone ?? ""} onChange={(v) => set("contact_phone", v)} invalid={!!issueFor("contact_phone").error} />)}
              {field("website", text("website", { type: "url", inputMode: "url", placeholder: "https://" }))}
              {field("expected_annual_spend_inr", text("expected_annual_spend_inr", { inputMode: "numeric", placeholder: "e.g. 2500000" }), { hint: inrInWords(values.expected_annual_spend_inr) ?? "Roughly how much business you expect with us per year." })}
              {field("category", <>{text("category", { list: "categories" })}<datalist id="categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist></>)}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>MSME (Udyam) — optional</CardTitle>
              <CardDescription>If you&apos;re registered as a micro, small or medium enterprise, add your Udyam number and upload the Udyam certificate on the Documents step. Verified micro and small enterprises are paid on MSME terms.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              {field("udyam_number", text("udyam_number", { placeholder: "UDYAM-MH-26-0012345" }))}
              {field(
                "msme_class_claimed",
                <SelectInput name="msme_class_claimed" value={values.msme_class_claimed ?? ""} onChange={(v) => set("msme_class_claimed", v)} invalid={!!issueFor("msme_class_claimed").error} placeholder="Not an MSME / not sure" options={[{ value: "micro", label: "Micro" }, { value: "small", label: "Small" }, { value: "medium", label: "Medium" }]} />,
              )}
            </CardContent>
          </Card>
        </>
      )}

      {step === "tax" && (
        <Card>
          <CardHeader>
            <CardTitle>Tax registration</CardTitle>
            <CardDescription>Your GSTIN is 15 characters. We show it in groups (state – PAN – entity, Z, check) to make typos easy to spot.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            {field("gstin", <GstinInput name="gstin" value={values.gstin ?? ""} onChange={(v) => set("gstin", v)} invalid={!!issueFor("gstin").error} />)}
            {field("pan", <PanInput name="pan" value={values.pan ?? ""} onChange={(v) => set("pan", v)} invalid={!!issueFor("pan").error} />, {
              source: panFromGstin ? "GSTIN (characters 3–12)" : undefined,
            })}
          </CardContent>
        </Card>
      )}

      {step === "bank" && (
        <Card>
          <CardHeader>
            <CardTitle>Bank account</CardTitle>
            <CardDescription>Where we&apos;ll pay you. The account must be in your company&apos;s name. We store the number encrypted and only ever show the last 4 digits.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">{field("bank.holder_name", text("bank.holder_name"), { hint: "As printed on your cheque." })}</div>
            {field(
              "bank.ifsc",
              <IfscInput
                name="bank.ifsc"
                value={values["bank.ifsc"] ?? ""}
                onChange={(v) => set("bank.ifsc", v)}
                invalid={!!issueFor("bank.ifsc").error}
                confirmed={!!ifscConfirmed && ifscConfirmed === sanitizeId(values["bank.ifsc"])}
                onConfirm={(yes) => setIfscConfirmed(yes ? sanitizeId(values["bank.ifsc"]) : null)}
                chequeBank={cheque.bank}
                onFound={setIfscFound}
              />,
            )}
            <div className="md:col-span-2" onBlurCapture={() => setTouched((t) => new Set(t).add("bank.account_number"))}>
              <AccountInputs
                number={account.number}
                confirm={account.confirm}
                onNumber={(v) => setAccount((a) => ({ ...a, number: v }))}
                onConfirm={(v) => setAccount((a) => ({ ...a, confirm: v }))}
                savedLast4={savedLast4}
                issue={issueFor("bank.account_number")}
                chequeLast4={cheque.last4}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {step === "documents" && (
        <Card>
          <CardHeader>
            <CardTitle>Documents</CardTitle>
            <CardDescription>
              Required for a {values.entity_type ? ENTITY_LABELS[values.entity_type as EntityType]?.toLowerCase() : "business"}: {[...requiredDocs].map((s) => SLOT_INFO[s as DocumentSlot].label).join(", ")}. A clear phone photo is fine — we check it as soon as you choose it.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">{DOCUMENT_SLOTS.map((s) => slotCard(s))}</CardContent>
        </Card>
      )}

      {step === "review" && (
        <ReviewStep
          values={values}
          savedLast4={savedLast4}
          docs={docs}
          requiredDocs={requiredDocs}
          problems={errorsFor("review")}
          onEdit={(key) => goTo(key.startsWith("doc:") ? "documents" : stepOfField(key), key)}
        />
      )}

      {step === "review" && missingDocs.length > 0 && (
        <div className="grid gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 p-3 text-sm">
          <p>▲ Required document{missingDocs.length === 1 ? "" : "s"} not uploaded yet: {missingDocs.map((m) => SLOT_INFO[m.key.slice(4) as DocumentSlot].label).join(", ")}.</p>
          <p className="text-muted-foreground">Best is to upload {missingDocs.length === 1 ? "it" : "them"} now. If you don&apos;t have {missingDocs.length === 1 ? "it" : "them"} to hand, you can still submit — we&apos;ll check everything else and ask you for {missingDocs.length === 1 ? "it" : "them"} in your fix list.</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={acceptMissing} onChange={(e) => setAcceptMissing(e.target.checked)} />
            Submit without {missingDocs.length === 1 ? "it" : "them"} — I&apos;ll upload {missingDocs.length === 1 ? "it" : "them"} when you ask
          </label>
        </div>
      )}

      {submitError && (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <p className="text-destructive">✖ {submitError.message}</p>
          {submitError.issues.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {submitError.issues.map((i) => (
                <li key={i.key}>
                  {i.error}{" "}
                  <button type="button" className="underline" onClick={() => goTo(i.key.startsWith("doc:") ? "documents" : stepOfField(i.key), i.key)}>
                    Fix
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {idx > 0 && (
          <Button type="button" variant="outline" onClick={() => goTo(STEPS[idx - 1].key)}>
            ← Back
          </Button>
        )}
        {step !== "review" ? (
          <Button type="button" onClick={next}>
            Next: {STEPS[idx + 1].label} →
          </Button>
        ) : (
          <>
            <Button type="button" onClick={() => void submit()} disabled={submitting || busySlots.size > 0}>
              {submitting ? "Submitting…" : busySlots.size ? "Waiting for uploads…" : "Submit application"}
            </Button>
            <span className="text-sm text-muted-foreground">Automated checks usually take under a minute.</span>
          </>
        )}
      </div>
    </div>
  );
}

function ReviewStep({
  values,
  savedLast4,
  docs,
  requiredDocs,
  problems,
  onEdit,
}: {
  values: WizardValues;
  savedLast4: string | null;
  docs: Partial<Record<DocumentSlot, DocState>>;
  requiredDocs: Set<string>;
  problems: { key: string; error: string }[];
  onEdit: (key: string) => void;
}) {
  const bad = new Map(problems.map((p) => [p.key, p.error]));
  const show = (key: FieldKey) => {
    if (key === "bank.account_number") return savedLast4 ? `•••• ${savedLast4}` : "";
    if (key === "entity_type") return values.entity_type ? ENTITY_LABELS[values.entity_type as EntityType] : "";
    return values[key] ?? "";
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Review &amp; submit</CardTitle>
        <CardDescription>Check everything once. Use Edit to change anything.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {problems.length > 0 && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive">
            ✖ {problems.length} thing{problems.length === 1 ? "" : "s"} to fix before you can submit — marked below.
          </p>
        )}
        {STEPS.filter((s) => s.fields.length).map((s) => (
          <section key={s.key} aria-labelledby={`rev-${s.key}`}>
            <h3 id={`rev-${s.key}`} className="mb-2 font-medium">{s.label}</h3>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[12rem_1fr_auto]">
              {(s.fields as readonly FieldKey[]).filter((k) => show(k) || bad.has(k)).map((k) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{FIELD_LABELS[k]}</dt>
                  <dd className={`break-words ${["gstin", "pan", "bank.ifsc", "cin_or_llpin"].includes(k) ? "font-mono" : ""}`}>
                    {show(k) || <span className="text-muted-foreground">—</span>}
                    {bad.has(k) && <span className="block text-destructive">✖ {bad.get(k)}</span>}
                  </dd>
                  <dd>
                    <button type="button" className="text-sm underline" onClick={() => onEdit(k)}>
                      Edit<span className="sr-only"> {FIELD_LABELS[k]}</span>
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <section aria-labelledby="rev-docs">
          <h3 id="rev-docs" className="mb-2 font-medium">Documents</h3>
          <ul className="grid gap-1 text-sm">
            {DOCUMENT_SLOTS.filter((s) => docs[s] || requiredDocs.has(s)).map((s) => (
              <li key={s} className="flex flex-wrap gap-2">
                <span className="w-56 text-muted-foreground">{SLOT_INFO[s].label}</span>
                {docs[s] ? <span className="break-all">✔ {docs[s]!.fileName}{!docs[s]!.quality.ok && <span className="text-amber-700 dark:text-amber-400"> · may be hard to read</span>}{docs[s]!.warning && <span className="text-amber-700 dark:text-amber-400"> · {docs[s]!.warning}</span>}</span> : <span className="text-destructive">✖ Missing</span>}
                <button type="button" className="underline" onClick={() => onEdit(`doc:${s}`)}>
                  {docs[s] ? "Replace" : "Upload"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </CardContent>
    </Card>
  );
}
