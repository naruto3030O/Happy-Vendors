"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Eye, LoaderCircle, Mail, TriangleAlert } from "lucide-react";
import { AccountInputs, ErrorText, Field, fieldId, GstinInput, IfscInput, PanInput, PhoneInput, PincodeInput, SelectInput, TextInput, WarnText } from "@/components/vendor/fields";
import { DocumentSlotCard, type SlotDoc } from "@/components/vendor/document-slot";
import { DemoBox, DemoSelect, useBottomBarSpace, useDevMode } from "@/components/hv/dev-mode";
import { FileTypeIcon, SLOT_CARD } from "@/components/hv/brand";
import { WorkingModal } from "@/components/hv/modal";
import { btn, Note, PageTitle, SectionCard, SectionHeading, TextButton } from "@/components/hv/ui";
import { ENTITY_LABELS, findState, formatGstinForDisplay, sanitizeId, STATES, validateAccountNumber, validateGstin, type EntityType } from "@/lib/validators";
import {
  ENTITY_TYPES,
  FIELD_LABELS,
  fieldIssue,
  inrInWords,
  requiredDocuments,
  requiredFields,
  SLOT_INFO,
  stepErrors,
  type DocumentSlot,
  type FieldKey,
  type RulesForForm,
  type WizardValues,
} from "@/lib/vendor/form";
import type { Draft, DraftDocument } from "@/lib/vendor/draft";
import type { QualityThresholds } from "@/lib/vendor/image-quality";
import { applicableSuggestions, type PrefillResult } from "@/lib/vendor/prefill";
import { cn } from "@/lib/utils";
import { cinDisplay, group4, maskedAccount, phoneDisplay } from "@/lib/format";
import { attachDocumentAction, attachSampleDocumentsAction, loadSampleAction, readDocumentAction, removeDocumentAction, saveDraftAction, submitApplicationAction, viewDocumentAction } from "./actions";

const SOURCE_LABEL: Record<DocumentSlot, string> = {
  gst_certificate: "GST certificate",
  pan_card: "PAN card",
  cancelled_cheque: "cancelled cheque",
  incorporation_certificate: "certificate of incorporation",
  msme_certificate: "Udyam certificate",
  other: "document",
};
const CATEGORIES = ["Logistics", "Raw materials", "Packaging", "Electricals", "IT services", "Food and catering", "Office supplies", "Facilities", "Professional services", "Other"];
const MAIN_SLOTS: DocumentSlot[] = ["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate"];

type WStep = "documents" | "details" | "review";
const W_STEPS: { key: WStep; label: string }[] = [
  { key: "documents", label: "Upload documents" },
  { key: "details", label: "Details" },
  { key: "review", label: "Review and submit" },
];

/** The details page and the review page share these sections. */
const SECTIONS: { key: string; title: string; fields: FieldKey[] }[] = [
  { key: "company", title: "Company details", fields: ["legal_name", "trade_name", "entity_type", "cin_or_llpin", "address_line", "pincode", "city", "state"] },
  { key: "contact", title: "Contact details", fields: ["contact_name", "contact_email", "contact_phone", "website", "category", "expected_annual_spend_inr"] },
  { key: "tax", title: "Tax registration", fields: ["gstin", "pan", "udyam_number", "msme_class_claimed"] },
  { key: "bank", title: "Bank details", fields: ["bank.holder_name", "bank.ifsc", "bank.account_number"] },
];

type SaveState = { kind: "idle" | "saving" | "saved" | "error"; at?: string; message?: string };
type DocState = SlotDoc & { id: string };

function toSlotDoc(d: DraftDocument, note?: string | null): DocState {
  return { id: d.id, fileName: d.fileName, pageCount: d.pageCount, quality: d.quality, warning: d.prefill?.wrongSlot ?? null, note: note ?? null };
}
export function newIdempotencyKey() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const DEMO_FIXTURE_KEY = "hv-demo-fixture";

/**
 * The application wizard: Upload documents → Details → Review and submit.
 *
 * Each document is read by the AI as soon as it is uploaded; "Next" waits for any reading still in
 * progress ("I am checking your documents"), then the details page shows what was filled from which
 * document ("please confirm") and what the AI couldn't read ("please type it"). Everything autosaves.
 * Required documents are mandatory; only dev mode (admin demo mode) may submit without them (E5).
 */
export function ApplicationWizard({
  draft,
  ownerId,
  rules,
  thresholds,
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
  const { on: dev } = useDevMode();
  const [values, setValues] = useState<WizardValues>(draft.values);
  const [prefilledFrom, setPrefilledFrom] = useState(draft.prefilledFrom);
  const [unsureFrom, setUnsureFrom] = useState<Partial<Record<FieldKey, DocumentSlot>>>({});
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
  const [step, setStep] = useState<WStep>(draft.documents.length ? "details" : "documents");
  const [attempted, setAttempted] = useState<Set<WStep>>(new Set());
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [save, setSave] = useState<SaveState>(draft.savedAt ? { kind: "saved", at: draft.savedAt } : { kind: "idle" });
  const [busySlots, setBusySlots] = useState<Set<DocumentSlot>>(new Set());
  const [reading, setReading] = useState<Set<DocumentSlot>>(new Set());
  /** Documents whose AI reading failed or timed out: offered "Retry" or "Enter details manually". */
  const [readFailed, setReadFailed] = useState<Set<DocumentSlot>>(new Set());
  const [checkProgress, setCheckProgress] = useState<number | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [submitProgress, setSubmitProgress] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<{ message: string; issues: { key: string; error: string }[] } | null>(null);
  const [acceptMissing, setAcceptMissing] = useState(false);
  const [sample, setSample] = useState<{ busy: boolean; note: string | null; recorded: boolean }>({ busy: false, note: null, recorded: false });
  const [idempotencyKey] = useState(newIdempotencyKey); // one per page load: a double click submits once
  const readPromises = useRef(new Map<DocumentSlot, Promise<void>>());

  const accountInput = { number: account.number, confirm: account.confirm, savedLast4 };
  const required = useMemo(() => new Set(requiredFields(rules, values.entity_type)), [rules, values.entity_type]);
  const requiredDocs = useMemo(() => new Set(requiredDocuments(rules, values.entity_type)), [rules, values.entity_type]);
  // Before the business type is known, only the documents every business type needs are required.
  const alwaysRequired = useMemo(() => {
    const lists = Object.values(rules.required_documents);
    return new Set(lists.length ? lists.reduce((a, b) => a.filter((x) => b.includes(x))) : []);
  }, [rules.required_documents]);
  const docRequired = (slot: DocumentSlot) => (values.entity_type ? requiredDocs.has(slot) : alwaysRequired.has(slot));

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
    if (unsureFrom[key]) setUnsureFrom((p) => ({ ...p, [key]: undefined }));
    if (key === "bank.ifsc") setIfscConfirmed(null);
  };
  const confirmSource = (key: FieldKey) => setPrefilledFrom((p) => ({ ...p, [key]: undefined }));

  const applyPrefill = (slot: DocumentSlot, p: PrefillResult) => {
    const apply = applicableSuggestions(p.suggestions, slot, latest.current.values, latest.current.prefilledFrom);
    if (apply.length) {
      latest.current = { ...latest.current, values: { ...latest.current.values, ...Object.fromEntries(apply.map((s) => [s.key, s.value])) } };
      setValues((prev) => ({ ...prev, ...Object.fromEntries(apply.map((s) => [s.key, s.value])) }));
      setPrefilledFrom((prev) => ({ ...prev, ...Object.fromEntries(apply.map((s) => [s.key, slot])) }));
      if (apply.some((s) => s.key === "pan")) setPanFromGstin(false);
    }
    const unsure = (p.unsure ?? []).filter((k) => !(latest.current.values[k] ?? "").trim());
    if (unsure.length) setUnsureFrom((prev) => ({ ...Object.fromEntries(unsure.map((k) => [k, slot])), ...prev }));
    if (slot === "cancelled_cheque") setCheque({ last4: p.chequeAccountLast4, bank: p.chequeBank });
    return apply.length;
  };

  /** Read one uploaded document with the AI (or reuse its stored reading). Tracked so "Next" can wait. */
  const startRead = (slot: DocumentSlot, docId: string) => {
    setReading((s) => new Set(s).add(slot));
    setReadFailed((s) => {
      const n = new Set(s);
      n.delete(slot);
      return n;
    });
    const failed = () => setReadFailed((s) => new Set(s).add(slot));
    // A reading that takes longer than this counts as failed (the vendor can retry or type the details).
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), READ_TIMEOUT_MS));
    const p = Promise.race([readDocumentAction(docId), timeout])
      .then((res) => {
        let note: string;
        let warning: string | null = null;
        if (!res.ok) {
          note = res.error;
          failed();
        } else if (res.error) {
          note = res.error;
          failed();
        } else if (res.skipped) note = "Not read automatically — the photo isn't clear enough. You can type the details on the next step.";
        else if (!res.prefill) note = "";
        else if (res.prefill.wrongSlot) {
          warning = res.prefill.wrongSlot;
          note = "";
        } else if (!res.prefill.legible) {
          note = "";
          warning = "We couldn't read this document. Please upload a clearer copy, or type the details on the next step.";
        } else {
          const n = applyPrefill(slot, res.prefill);
          note = n ? `Filled ${n} detail${n === 1 ? "" : "s"} from this document — please check them on the next step.` : "Read — nothing new to fill in.";
        }
        setDocs((d) => (d[slot]?.id === docId ? { ...d, [slot]: { ...d[slot]!, note, warning } } : d));
      })
      .catch(() => {
        failed();
        setDocs((d) => (d[slot]?.id === docId ? { ...d, [slot]: { ...d[slot]!, note: "We couldn't read this document automatically. You can retry, or type the details on the next step." } } : d));
      })
      .finally(() => {
        setReading((s) => {
          const n = new Set(s);
          n.delete(slot);
          return n;
        });
        if (readPromises.current.get(slot) === p) readPromises.current.delete(slot);
      });
    readPromises.current.set(slot, p);
  };

  const onUploaded = (slot: DocumentSlot) => async (path: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const r = await attachDocumentAction({ slot, path });
    if (!r.ok) return r;
    setDocsError(null);
    setDocs((d) => ({ ...d, [slot]: toSlotDoc(r.doc, r.doc.quality.ok ? null : "Not read automatically — the photo isn't clear enough. You can still submit it, or upload a clearer one.") }));
    if (r.doc.quality.ok) startRead(slot, r.doc.id);
    return { ok: true };
  };
  const onRemove = (slot: DocumentSlot) => async () => {
    const r = await removeDocumentAction(slot);
    if (r.ok) {
      setDocs((d) => ({ ...d, [slot]: undefined }));
      setReadFailed((s) => {
        const n = new Set(s);
        n.delete(slot);
        return n;
      });
    }
  };
  const retryReads = () => {
    for (const slot of readFailed) {
      const id = docs[slot]?.id;
      if (id) startRead(slot, id);
    }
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
    const showError = attempted.has("details") || attempted.has("review") || touched.has(key);
    if (key === "bank.ifsc" && !i.error && ifscFound && ifscConfirmed !== sanitizeId(values["bank.ifsc"]) && showError) return { error: "Please confirm your bank and branch below." };
    return showError ? i : { warning: i.warning, hint: i.hint };
  };
  const detailErrors = (): { key: string; error: string }[] => {
    const e: { key: string; error: string }[] = [...stepErrors("company", values, rules, accountInput), ...stepErrors("tax", values, rules, accountInput), ...stepErrors("bank", values, rules, accountInput)];
    if (ifscFound && !e.some((x) => x.key === "bank.ifsc") && ifscConfirmed !== sanitizeId(values["bank.ifsc"])) e.push({ key: "bank.ifsc", error: "Please confirm your bank and branch." });
    const order = SECTIONS.flatMap((s) => s.fields) as string[];
    return e.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  };
  const focusField = (key: string) =>
    setTimeout(() => {
      const el = document.getElementById(fieldId(key));
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
    }, 60);
  const goTo = (s: WStep, focus?: string) => {
    setStep(s);
    if (focus) focusField(focus);
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const idx = W_STEPS.findIndex((s) => s.key === step);

  async function nextFromDocuments() {
    setAttempted((a) => new Set(a).add("documents"));
    if (busySlots.size) {
      setDocsError("Please wait for your uploads to finish.");
      return;
    }
    const missing = MAIN_SLOTS.filter((s) => docRequired(s) && !docs[s]);
    if (missing.length && !dev) {
      setDocsError(`Upload your ${missing.map((s) => SOURCE_LABEL[s]).join(", ").replace(/, ([^,]*)$/, " and $1")} to continue.`);
      focusField(`doc:${missing[0]}`);
      return;
    }
    setDocsError(null);
    if (readPromises.current.size) {
      // The bar moves as each document's reading finishes, easing toward the next step meanwhile.
      const pending = [...readPromises.current.values()];
      let done = 0;
      const cap = () => 10 + (85 * Math.min(pending.length, done + 0.85)) / pending.length;
      setCheckProgress(8);
      const tick = setInterval(() => setCheckProgress((p) => (p === null ? p : p + (cap() - p) * 0.15)), 250);
      for (const pr of pending)
        void pr.finally(() => {
          done++;
          setCheckProgress((p) => (p === null ? p : Math.max(p, 10 + (85 * done) / pending.length)));
        });
      // Wait for every reading, and show the screen long enough to read (never a flash).
      await Promise.all([Promise.allSettled(pending), new Promise((r) => setTimeout(r, 900))]);
      clearInterval(tick);
      setCheckProgress(100);
      await new Promise((r) => setTimeout(r, 400));
      setCheckProgress(null);
    }
    goTo("details");
  }

  function nextFromDetails() {
    setAttempted((a) => new Set(a).add("details"));
    const errs = detailErrors();
    if (errs.length) return focusField(errs[0].key);
    goTo("review");
  }

  async function submit() {
    if (submitProgress !== null) return;
    const errs = detailErrors();
    setAttempted(new Set<WStep>(["documents", "details", "review"]));
    if (errs.length) {
      setSubmitError({ message: "A few details still need your attention:", issues: errs });
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (missingDocs.length && !(dev && acceptMissing)) {
      setSubmitError({ message: "Upload these documents before you submit:", issues: missingDocs });
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setSubmitError(null);
    setSubmitProgress(8);
    const tick = setInterval(() => setSubmitProgress((p) => (p === null ? p : Math.min(88, p + (88 - p) * 0.12))), 300);
    const typedAccount = validateAccountNumber(account.number, account.confirm).ok ? account : undefined;
    const fail = (message: string, issues: { key: string; error: string }[] = []) => {
      clearInterval(tick);
      setSubmitProgress(null);
      setSubmitError({ message, issues });
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    if (!(await doSave(typedAccount))) return fail("We couldn't save your latest changes. Check your connection and try again.");
    const r = await submitApplicationAction(idempotencyKey, missingDocs.length > 0 && dev && acceptMissing);
    if (!r.ok) return fail(r.error, r.issues ?? []);
    clearInterval(tick);
    setSubmitProgress(100);
    await new Promise((res) => setTimeout(res, 450));
    router.push("/vendor/application?submitted=1");
  }

  // ── dev mode: test cases
  async function loadSample(id: string, withDocuments: boolean) {
    if (!id) return;
    setSample((s) => ({ ...s, busy: true, note: null }));
    const r = await loadSampleAction(id);
    if (!r.ok) return setSample((s) => ({ ...s, busy: false, note: r.error }));
    latest.current = { ...latest.current, values: r.values };
    setValues(r.values);
    setPrefilledFrom({});
    setUnsureFrom({});
    setPanFromGstin(false);
    setIfscConfirmed(null);
    setAccount({ number: r.accountNumber, confirm: r.accountNumber });
    try {
      localStorage.setItem(DEMO_FIXTURE_KEY, id);
    } catch {
      // only used to offer the fix-step files later
    }
    if (!withDocuments) return setSample((s) => ({ ...s, busy: false, note: `Typed fields filled from ${id}.` }));
    const d = await attachSampleDocumentsAction(id, sample.recorded);
    if (!d.ok) return setSample((s) => ({ ...s, busy: false, note: d.error }));
    readPromises.current.clear();
    setCheque({ last4: null, bank: null });
    setDocs(Object.fromEntries(d.docs.map((doc) => [doc.slot, toSlotDoc(doc, doc.quality.ok ? null : "Not read automatically — the photo isn't clear enough.")])));
    for (const doc of d.docs) if (doc.quality.ok) startRead(doc.slot, doc.id);
    setSample((s) => ({ ...s, busy: false, note: d.docs.length ? `Loaded ${id}: ${d.docs.length} document${d.docs.length === 1 ? "" : "s"} and the typed fields.${s.recorded ? " Using recorded AI readings." : ""}` : `Loaded ${id}: this case has no documents (it is caught from the form alone).` }));
  }

  // ── rendering helpers
  const field = (key: FieldKey, input: ReactNode, opts: { hint?: ReactNode; source?: string | null; className?: string } = {}) => (
    <div className={opts.className} onBlurCapture={() => setTouched((t) => (t.has(key) ? t : new Set(t).add(key)))}>
      <Field
        name={key}
        label={FIELD_LABELS[key]}
        required={required.has(key)}
        issue={issueFor(key)}
        hint={opts.hint}
        unsure={unsureFrom[key] && !(values[key] ?? "").trim() ? SOURCE_LABEL[unsureFrom[key]!] : null}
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
      required={docRequired(slot)}
      doc={docs[slot] ?? null}
      ownerId={ownerId}
      folder={draft.submissionId}
      thresholds={thresholds}
      onUploaded={onUploaded(slot)}
      onRemove={onRemove(slot)}
      onBusy={onBusy(slot)}
      reading={reading.has(slot)}
      highlight={attempted.has("documents") && !dev && docRequired(slot) && !docs[slot]}
    />
  );
  const anyPrefilled = Object.values(prefilledFrom).some(Boolean);
  const detailErrorsShown = attempted.has("details") ? detailErrors() : [];
  const saveText =
    save.kind === "saving" ? <span className="text-soft">Saving…</span> : save.kind === "saved" && save.at ? <span className="text-link">✓ Saved {istTime(save.at)}</span> : save.kind === "error" ? <span className="text-[#C62828]">{save.message}</span> : null;

  return (
    <div className="grid gap-10 pb-[12.5rem] md:gap-14">
      {step === "documents" && <PageTitle green="documents" sub={<>Saved as you go — you can stop and continue later on any device. <span role="status" aria-live="polite" className="ml-2 text-sm md:text-base">{saveText}</span></>}>Upload</PageTitle>}
      {step === "details" && (
        <PageTitle green="details" sub={<>{anyPrefilled ? "Fill up your company details, some details have been filled by our AI from your uploaded documents." : "Fill up your company, tax and bank details."} <span role="status" aria-live="polite" className="ml-2 text-sm md:text-base">{saveText}</span></>}>
          Company
        </PageTitle>
      )}
      {step === "review" && <PageTitle green="submit" sub="Check everything once. Use edit to change anything.">Review and</PageTitle>}

      {draft.invite && step !== "review" && (
        <Note tone="link" icon={<Mail />} role="status">
          {draft.invite.requester} invited {draft.invite.company} — needed by {new Date(`${draft.invite.needed_by}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}. We filled in your company name and contact email from the invite; please check them.
        </Note>
      )}

      {step !== "review" && (
        <DemoBox title={step === "documents" ? "load a test case (its documents and typed fields)" : "fill the typed fields from a test case"}>
          <DemoSelect
            label="Test case"
            placeholder={sample.busy ? "Loading…" : "Choose test case…"}
            disabled={sample.busy}
            value=""
            options={samples.map((s) => ({ value: s.id, label: `${s.id} — ${s.title}` }))}
            onChange={(v) => void loadSample(v, step === "documents")}
          />
          {step === "documents" && (
            <label className="flex cursor-pointer items-center gap-2 text-base text-[#3F3F3F]">
              <input type="checkbox" checked={sample.recorded} onChange={(e) => setSample((s) => ({ ...s, recorded: e.target.checked }))} className="size-4 accent-[#1C1C1C]" />
              Use recorded AI readings (no API calls) — for a slow or rate-limited AI
            </label>
          )}
          {sample.note && <p className="text-base text-[#3F3F3F]" role="status">{sample.note}</p>}
        </DemoBox>
      )}

      {step === "documents" && (
        <section aria-label="Documents" className="grid gap-6">
          <div className="grid gap-8 lg:grid-cols-2 lg:gap-x-[4.5rem] lg:gap-y-12">{MAIN_SLOTS.map((s) => slotCard(s))}</div>
          <div className="lg:w-[calc(50%-2.25rem)]">{slotCard("msme_certificate")}</div>
          <p className="text-base text-ink md:text-xl">
            Documents marked with <span className="text-[#E53935]">*</span> are mandatory to upload.
            {!values.entity_type && " The incorporation certificate is required for companies and LLPs."}
          </p>
          {docsError && (
            <div role="alert">
              <ErrorText>{docsError}</ErrorText>
            </div>
          )}
          {dev && attempted.has("documents") && MAIN_SLOTS.some((s) => docRequired(s) && !docs[s]) && <p className="text-base text-soft">Dev mode: you can continue without the missing documents to test E5.</p>}
        </section>
      )}

      {step === "details" && (
        <>
          {detailErrorsShown.length > 0 && (
            <div role="alert">
              <ErrorText>
                {detailErrorsShown.length} thing{detailErrorsShown.length === 1 ? "" : "s"} to fix before you continue — marked below.
              </ErrorText>
            </div>
          )}
          <SectionCard title="Company details" id="sec-company">
            <div className="grid gap-x-12 gap-y-10 md:grid-cols-2">
              {field("legal_name", text("legal_name", { autoComplete: "organization" }), { hint: "Exactly as on your GST certificate.", className: "md:col-span-2" })}
              {field("trade_name", text("trade_name"))}
              {field(
                "entity_type",
                <SelectInput name="entity_type" value={values.entity_type ?? ""} onChange={(v) => set("entity_type", v)} invalid={!!issueFor("entity_type").error} placeholder="Choose…" options={ENTITY_TYPES.map((t) => ({ value: t, label: ENTITY_LABELS[t as EntityType] }))} />,
              )}
              {(required.has("cin_or_llpin") || values.cin_or_llpin) &&
                field("cin_or_llpin", text("cin_or_llpin", { placeholder: values.entity_type === "llp" ? "AAB-1234" : "U51909DL2016PTC301245" }), { hint: values.entity_type === "llp" ? "Your LLPIN, e.g. AAB-1234." : "21 characters, on your certificate of incorporation.", className: "md:col-span-2" })}
              {field("address_line", text("address_line", { autoComplete: "street-address" }), { className: "md:col-span-2" })}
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
            </div>
          </SectionCard>

          <SectionCard title="Contact details" id="sec-contact">
            <div className="grid gap-x-12 gap-y-10 md:grid-cols-2">
              {field("contact_name", text("contact_name", { autoComplete: "name" }))}
              {field("contact_email", text("contact_email", { type: "email", inputMode: "email", autoComplete: "email" }), { hint: "Use your company email address if you have one." })}
              {field("contact_phone", <PhoneInput name="contact_phone" value={values.contact_phone ?? ""} onChange={(v) => set("contact_phone", v)} invalid={!!issueFor("contact_phone").error} />)}
              {field("website", text("website", { type: "url", inputMode: "url", placeholder: "https://" }))}
              {field("category", <>{text("category", { list: "categories" })}<datalist id="categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist></>)}
              {field("expected_annual_spend_inr", text("expected_annual_spend_inr", { inputMode: "numeric", placeholder: "e.g. 2500000" }), { hint: inrInWords(values.expected_annual_spend_inr) ?? "Roughly how much business you expect with us per year." })}
            </div>
          </SectionCard>

          <SectionCard title="Tax registration" id="sec-tax">
            <div className="grid gap-x-12 gap-y-10 md:grid-cols-2">
              {field("gstin", <GstinInput name="gstin" value={values.gstin ?? ""} onChange={(v) => set("gstin", v)} invalid={!!issueFor("gstin").error} />)}
              {field("pan", <PanInput name="pan" value={values.pan ?? ""} onChange={(v) => set("pan", v)} invalid={!!issueFor("pan").error} />, { source: panFromGstin ? "GSTIN (characters 3–12)" : undefined })}
              {field("udyam_number", text("udyam_number", { placeholder: "UDYAM-MH-26-0012345" }), { hint: "Only if you are registered as a micro, small or medium enterprise." })}
              {field(
                "msme_class_claimed",
                <SelectInput name="msme_class_claimed" value={values.msme_class_claimed ?? ""} onChange={(v) => set("msme_class_claimed", v)} invalid={!!issueFor("msme_class_claimed").error} placeholder="Not an MSME / not sure" options={[{ value: "micro", label: "Micro" }, { value: "small", label: "Small" }, { value: "medium", label: "Medium" }]} />,
              )}
            </div>
          </SectionCard>

          <SectionCard title="Bank details" id="sec-bank" description="Where we’ll pay you. The account must be in your company’s name. We store the number encrypted and only ever show the last 4 digits.">
            <div className="grid gap-x-12 gap-y-10 md:grid-cols-2">
              {field("bank.holder_name", text("bank.holder_name"), { hint: "As printed on your cheque.", className: "md:col-span-2" })}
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
            </div>
          </SectionCard>
        </>
      )}

      {step === "review" && (
        <ReviewStep
          values={values}
          savedLast4={savedLast4}
          docs={docs}
          requiredDocs={requiredDocs}
          problems={detailErrors()}
          submitError={submitError}
          dev={dev}
          acceptMissing={acceptMissing}
          onAcceptMissing={setAcceptMissing}
          missingDocs={missingDocs}
          onEdit={(key) => (key.startsWith("doc:") ? goTo("documents", key) : goTo("details", key))}
        />
      )}

      <BottomBar
        stepIndex={idx}
        onBack={idx > 0 ? () => goTo(W_STEPS[idx - 1].key) : undefined}
        primary={
          step === "review"
            ? { label: submitProgress !== null ? "Submitting…" : busySlots.size ? "Waiting for uploads…" : "Submit", onClick: () => void submit(), disabled: submitProgress !== null || busySlots.size > 0 }
            : { label: "Next", onClick: () => void (step === "documents" ? nextFromDocuments() : nextFromDetails()), disabled: checkProgress !== null }
        }
        summary={step === "documents" ? <DocumentsSummary uploaded={Object.values(docs).filter(Boolean).length} reading={reading.size} failed={[...readFailed].filter((s) => docs[s]).map((s) => SOURCE_LABEL[s])} onRetry={retryReads} onManual={() => goTo("details")} /> : null}
      />

      <WorkingModal open={checkProgress !== null} image="/brand/robot-reading.webp" title="I am" green="checking" after="your documents" text="This may take a few seconds, stay tuned…" progress={checkProgress} />
      <WorkingModal open={submitProgress !== null} image="/brand/robot-handoff.webp" title="Submitting your" green="application" text="This may take a few seconds, stay tuned…" progress={submitProgress} />
    </div>
  );
}

const READ_TIMEOUT_MS = 90_000;

/**
 * Beside "Next" on the Documents step: what the AI is doing ("Reading 2 of 4 documents…"), and when
 * a reading failed or timed out, "Retry" or "Enter details manually".
 */
function DocumentsSummary({ uploaded, reading, failed, onRetry, onManual }: { uploaded: number; reading: number; failed: string[]; onRetry: () => void; onManual: () => void }) {
  if (!uploaded) return <span className="text-soft">Upload your documents to start.</span>;
  if (failed.length && !reading) {
    return (
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-2 text-[#9A5B00]"><TriangleAlert aria-hidden className="size-5 shrink-0" strokeWidth={1.75} /> We couldn’t read your {failed.join(", ").replace(/, ([^,]*)$/, " and $1")}.</span>
        <button type="button" onClick={onRetry} className="font-medium text-link underline underline-offset-4">Retry</button>
        <button type="button" onClick={onManual} className="font-medium text-link underline underline-offset-4">Enter details manually</button>
      </span>
    );
  }
  if (reading) {
    return (
      <span className="inline-flex items-center gap-2 text-ink">
        <LoaderCircle aria-hidden className="size-5 shrink-0 motion-safe:animate-spin" strokeWidth={1.75} /> Reading {uploaded - reading + 1} of {uploaded} document{uploaded === 1 ? "" : "s"}…
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-ink">
      <Check aria-hidden className="size-5 shrink-0 text-link" strokeWidth={2} /> {uploaded} document{uploaded === 1 ? "" : "s"} read
    </span>
  );
}

/** Fixed bottom bar: the segmented progress line, then a short summary and Back / Next. */
function BottomBar({ stepIndex, onBack, primary, summary }: { stepIndex: number; onBack?: () => void; primary: { label: string; onClick: () => void; disabled?: boolean }; summary?: ReactNode }) {
  useBottomBarSpace(112);
  const segments = W_STEPS.length + 1; // the last segment is "submitted"
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 bg-white">
      <div className="flex gap-3" aria-hidden>
        {Array.from({ length: segments }, (_, i) => (
          <span key={i} className={cn("h-3 flex-1", i <= stepIndex ? "bg-brand" : "bg-track")} />
        ))}
      </div>
      <p className="sr-only">
        Step {stepIndex + 1} of {W_STEPS.length}: {W_STEPS[stepIndex].label}
      </p>
      <div className="mx-auto flex max-w-[111rem] flex-wrap items-center justify-end gap-4 px-4 py-4 md:gap-7 md:px-16">
        {summary && (
          <p className="mr-auto text-sm md:text-base" role="status" aria-live="polite">
            {summary}
          </p>
        )}
        {onBack && (
          <button type="button" onClick={onBack} className={btn("outline", "lg", "h-14 w-36 border-[#9A9A9A] text-lg md:h-16 md:w-44 md:text-xl")}>
            Back
          </button>
        )}
        <button type="button" onClick={primary.onClick} disabled={primary.disabled} className={btn("dark", "lg", "h-14 min-w-44 text-lg md:h-16 md:min-w-[18.125rem] md:text-xl")}>
          {primary.label}
        </button>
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
  submitError,
  dev,
  acceptMissing,
  onAcceptMissing,
  missingDocs,
  onEdit,
}: {
  values: WizardValues;
  savedLast4: string | null;
  docs: Partial<Record<DocumentSlot, DocState>>;
  requiredDocs: Set<string>;
  problems: { key: string; error: string }[];
  submitError: { message: string; issues: { key: string; error: string }[] } | null;
  dev: boolean;
  acceptMissing: boolean;
  onAcceptMissing: (v: boolean) => void;
  missingDocs: { key: string; error: string }[];
  onEdit: (key: string) => void;
}) {
  const bad = new Map(problems.map((p) => [p.key, p.error]));
  const [viewError, setViewError] = useState<string | null>(null);
  const show = (key: FieldKey) => {
    const v = values[key] ?? "";
    if (key === "bank.account_number") return maskedAccount(savedLast4);
    if (key === "bank.ifsc") return group4(v);
    if (key === "cin_or_llpin") return cinDisplay(v);
    if (key === "entity_type") return v ? ENTITY_LABELS[v as EntityType] : "";
    if (key === "gstin") return v ? formatGstinForDisplay(v) : "";
    if (key === "msme_class_claimed") return v ? v[0].toUpperCase() + v.slice(1) : "";
    if (key === "expected_annual_spend_inr") return inrInWords(v) ?? v;
    if (key === "contact_phone") return phoneDisplay(v);
    return v;
  };
  async function view(id: string) {
    setViewError(null);
    const w = window.open("about:blank", "_blank");
    const r = await viewDocumentAction(id);
    if (r.ok && w) w.location.href = r.url;
    else {
      w?.close();
      setViewError(r.ok ? "Your browser blocked the new tab. Allow pop-ups for this site and try again." : r.error);
    }
  }
  const mono = (k: FieldKey) => ["gstin", "pan", "bank.ifsc", "cin_or_llpin", "udyam_number", "bank.account_number"].includes(k);

  return (
    <div className="grid gap-14 md:px-[4.75rem]">
      {submitError && (
        <div role="alert" className="grid gap-2">
          <ErrorText>{submitError.message}</ErrorText>
          {submitError.issues.length > 0 && (
            <ul className="grid gap-1 pl-6 text-sm md:text-base">
              {submitError.issues.map((i) => (
                <li key={i.key} className="flex flex-wrap gap-x-3">
                  <span className="text-ink">{i.error}</span>
                  <TextButton onClick={() => onEdit(i.key)}>{i.key.startsWith("doc:") ? "Upload" : "Fix"}</TextButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {SECTIONS.map((s) => {
        const keys = s.fields.filter((k) => show(k) || bad.has(k));
        if (!keys.length) return null;
        return (
          <section key={s.key} aria-labelledby={`rev-${s.key}`}>
            <SectionHeading id={`rev-${s.key}`}>{s.title.replace("registration", "details")}</SectionHeading>
            <dl className="mt-8 grid gap-x-6 gap-y-5 text-base md:grid-cols-[minmax(0,30.625rem)_minmax(0,1fr)_auto] md:text-xl">
              {keys.map((k) => (
                <div key={k} className="contents">
                  <dt className="text-soft">{FIELD_LABELS[k]}</dt>
                  <dd className={cn("min-w-0 break-words text-ink", mono(k) && "tracking-wider")}>
                    {show(k) || <span className="text-soft">—</span>}
                    {bad.has(k) && (
                      <span className="mt-1 block text-sm md:text-base">
                        <ErrorText>{bad.get(k)}</ErrorText>
                      </span>
                    )}
                  </dd>
                  <dd className="mb-3 md:mb-0 md:pl-20">
                    <TextButton onClick={() => onEdit(k)}>
                      Edit<span className="sr-only"> {FIELD_LABELS[k]}</span>
                    </TextButton>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}

      <section aria-labelledby="rev-docs">
        <SectionHeading id="rev-docs">Uploaded documents</SectionHeading>
        <ul className="mt-8 grid gap-5 text-base md:text-xl">
          {(["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate", "msme_certificate", "other"] as DocumentSlot[])
            .filter((s) => docs[s] || requiredDocs.has(s))
            .map((s) => {
              const d = docs[s];
              return (
                <li key={s} className="grid gap-x-6 gap-y-1 md:grid-cols-[minmax(0,28.125rem)_minmax(0,1fr)_auto] md:items-center">
                  <span className="text-soft">{SLOT_CARD[s].title}</span>
                  {d ? (
                    <span className="flex min-w-0 items-center gap-2 text-ink">
                      <FileTypeIcon name={d.fileName} />
                      <span className="truncate">{d.fileName}</span>
                    </span>
                  ) : (
                    <span className="text-[#C62828]">Not uploaded</span>
                  )}
                  <span className="flex gap-6 md:pl-10">
                    {d && (
                      <TextButton onClick={() => void view(d.id)} className="inline-flex items-center gap-1.5">
                        <Eye aria-hidden className="size-5" strokeWidth={1.75} /> View<span className="sr-only"> {SLOT_CARD[s].title}</span>
                      </TextButton>
                    )}
                    <TextButton onClick={() => onEdit(`doc:${s}`)}>{d ? "Replace" : "Upload"}<span className="sr-only"> {SLOT_CARD[s].title}</span></TextButton>
                  </span>
                  {d && (!d.quality.ok || d.warning) && (
                    <span className="text-sm md:col-span-3 md:text-base">
                      <WarnText>{d.warning ?? "This photo may be hard to read. You can still submit it."}</WarnText>
                    </span>
                  )}
                </li>
              );
            })}
        </ul>
        {viewError && (
          <div className="mt-4" role="alert">
            <ErrorText>{viewError}</ErrorText>
          </div>
        )}
        {missingDocs.length > 0 && dev && (
          <label className="mt-6 flex cursor-pointer items-center gap-3 text-base text-ink md:text-lg">
            <input type="checkbox" checked={acceptMissing} onChange={(e) => onAcceptMissing(e.target.checked)} className="size-5 accent-[#2B7000]" />
            Dev mode: submit without {missingDocs.length === 1 ? "it" : "them"} — the checks will ask for {missingDocs.length === 1 ? "it" : "them"} (E5)
          </label>
        )}
      </section>
    </div>
  );
}
