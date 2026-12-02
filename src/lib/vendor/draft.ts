/**
 * The vendor's application draft (Section 14 wizard, Section 16 "autosave; resume from any device").
 *
 * A draft is an ordinary vendors row in status `draft` plus its next submissions row with
 * submitted_at = null. Everything the vendor types is saved there as they go, so the same draft opens
 * on any device after a magic-link sign-in, and an idle sign-out never loses work.
 *
 *  - The account number is never stored in plaintext, not even in a draft: once both entries match
 *    it is saved encrypted + keyed-hashed in bank_accounts (Assumption 18), and the form shows "saved,
 *    ending 4821". Draft vendors are ignored by the duplicate-account check (status `draft`).
 *  - Files go straight from the browser to Storage; attachDocument() checks the object
 *    (uploads.ts) and records it on the draft submission.
 *  - readDocumentForPrefill() is the smart upload: one AI reading per file, stored on the document
 *    row with the file's sha256, so the pipeline reuses it instead of reading the same bytes again.
 *
 * Every function takes the owner's profile id from the signed-in session (the server actions check
 * it) and only ever touches that owner's rows. Runs with the service-role client.
 */
import { readDocument, type DocumentAIProvider, type StoredReading, storedReadingFor } from "@/lib/ai";
import { encryptAccountNumber, hashAccountNumber } from "@/lib/crypto/bank";
import { createRun } from "@/lib/pipeline/orchestrator";
import { inspectImage, inspectPdf } from "@/lib/pipeline/files";
import { firstPages } from "@/lib/pipeline/stages/documents";
import { BUCKET } from "@/lib/pipeline/stages/util";
import type { Db, Rules } from "@/lib/pipeline/types";
import { formDataFromForm, vendorFieldsFromForm } from "@/lib/submissions/service";
import { validateAccountNumber } from "@/lib/validators";
import {
  DOCUMENT_SLOTS,
  FIELD_KEYS,
  fromFormData,
  requiredDocuments,
  SLOT_INFO,
  stepErrors,
  toSubmissionForm,
  type DocumentSlot,
  type FieldKey,
  type WizardValues,
} from "./form";
import { judgeQuality } from "./image-quality";
import { suggestionsFromReading, type PrefillResult } from "./prefill";
import { checkUploadedObject, displayName } from "./uploads";

export type DraftDocument = {
  id: string;
  slot: DocumentSlot;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  pageCount: number | null;
  quality: { ok: boolean; message: string | null };
  /** What the AI read at upload (null until read). */
  prefill: PrefillResult | null;
};

export type Draft = {
  vendorId: string;
  submissionId: string;
  version: number;
  values: WizardValues;
  /** field → slot it was filled from (shown as "Filled from your … — please confirm"). */
  prefilledFrom: Partial<Record<FieldKey, DocumentSlot>>;
  accountLast4: string | null;
  /** The IFSC the vendor confirmed after seeing its bank + branch (Section 16). */
  ifscConfirmed: string | null;
  /** Set when the vendor came through an employee's invite (Phase 7.5). */
  invite: InviteMeta | null;
  documents: DraftDocument[];
  savedAt: string | null;
};

export type ApplicationState =
  | { kind: "none" }
  | { kind: "draft"; draft: Draft }
  | { kind: "pending"; vendorId: string }
  | { kind: "locked"; vendorId: string; status: string };

export class DraftError extends Error {
  constructor(
    message: string,
    readonly issues: { key: string; error: string }[] = [],
  ) {
    super(message);
    this.name = "DraftError";
  }
}

export type InviteMeta = { id: string; company: string; requester: string; needed_by: string };
type Meta = { prefilled_from?: Partial<Record<FieldKey, DocumentSlot>>; saved_at?: string; ifsc_confirmed?: string | null; invite?: InviteMeta };

async function latestVendor(db: Db, ownerId: string) {
  const { data } = await db.from("vendors").select("id, status, created_at").eq("owner_profile_id", ownerId).order("created_at", { ascending: false }).limit(5);
  const rows = (data ?? []) as { id: string; status: string }[];
  if (!rows.length) return null;
  // While a draft race is being resolved (see ensureDraft), the oldest of the newest drafts wins.
  let i = 0;
  while (rows[i].status === "draft" && rows[i + 1]?.status === "draft") i++;
  return rows[i];
}

async function openSubmission(db: Db, vendorId: string) {
  const { data } = await db.from("submissions").select("id, version, form_data, submitted_at").eq("vendor_id", vendorId).order("version", { ascending: false }).limit(1).maybeSingle();
  return data as { id: string; version: number; form_data: Record<string, unknown> | null; submitted_at: string | null } | null;
}

/** Where this vendor account stands: no application, a draft to edit, fixes to make, or read-only. */
export async function applicationState(db: Db, ownerId: string): Promise<ApplicationState> {
  const v = await latestVendor(db, ownerId);
  if (!v) return { kind: "none" };
  if (v.status === "pending") return { kind: "pending", vendorId: v.id };
  if (v.status !== "draft") return { kind: "locked", vendorId: v.id, status: v.status };
  const sub = await openSubmission(db, v.id);
  if (!sub || sub.submitted_at) return { kind: "locked", vendorId: v.id, status: v.status };
  return { kind: "draft", draft: await loadDraft(db, v.id, sub) };
}

async function loadDraft(db: Db, vendorId: string, sub: NonNullable<Awaited<ReturnType<typeof openSubmission>>>): Promise<Draft> {
  const [{ data: bank }, { data: docs }] = await Promise.all([
    db.from("bank_accounts").select("account_last4").eq("vendor_id", vendorId).limit(1).maybeSingle(),
    db.from("documents").select("id, slot, storage_path, mime_type, size_bytes, page_count, blur_score, sha256, ai_reading").eq("submission_id", sub.id).order("created_at"),
  ]);
  const meta = ((sub.form_data ?? {})._meta ?? {}) as Meta;
  return {
    vendorId,
    submissionId: sub.id,
    version: sub.version,
    values: fromFormData(sub.form_data),
    prefilledFrom: meta.prefilled_from ?? {},
    accountLast4: (bank?.account_last4 as string | null) ?? null,
    documents: (docs ?? []).map((d) => toDraftDocument(d as DocRow)),
    savedAt: meta.saved_at ?? null,
    ifscConfirmed: meta.ifsc_confirmed ?? null,
    invite: meta.invite ?? null,
  };
}

type DocRow = { id: string; slot: string; storage_path: string; mime_type: string | null; size_bytes: number | null; page_count: number | null; blur_score: number | null; sha256: string | null; ai_reading: unknown };

function toDraftDocument(d: DocRow, quality?: { ok: boolean; message: string | null }): DraftDocument {
  const stored = d.sha256 ? storedReadingFor(d.ai_reading, d.sha256) : null;
  const q = quality ?? (d.blur_score !== null && d.blur_score !== undefined ? judgeQualityFromScore(d.blur_score) : { ok: true, message: null });
  return {
    id: d.id,
    slot: d.slot as DocumentSlot,
    fileName: displayName(d.storage_path),
    mimeType: d.mime_type,
    sizeBytes: d.size_bytes,
    pageCount: d.page_count,
    quality: q,
    prefill: stored ? suggestionsFromReading(stored.reading, d.slot as DocumentSlot) : null,
  };
}

function judgeQualityFromScore(blur: number) {
  return blur < 40 ? { ok: false, message: "This photo looks blurry — retake it?" } : { ok: true, message: null };
}

/** Get the draft, creating the vendors row + submission on first use. */
/**
 * Opens the account's draft, creating one if there is none. `allowNew` (Dev Mode, demo supplier)
 * also starts a fresh draft next to a submitted application (a pending one stays fixable from the
 * home page). It never deletes anything.
 */
export async function ensureDraft(db: Db, ownerId: string, opts: { allowNew?: boolean } = {}): Promise<Draft> {
  const state = await applicationState(db, ownerId);
  if (state.kind === "draft") return state.draft;
  if (state.kind !== "none" && !(opts.allowNew && (state.kind === "locked" || state.kind === "pending"))) throw new DraftError(state.kind === "pending" ? "Your application is waiting for fixes — use “What to fix”." : "Your application has been submitted and can't be edited now.");
  const { data: v, error } = await db.from("vendors").insert({ owner_profile_id: ownerId, status: "draft" }).select("id").single();
  if (error || !v) throw new Error(`Could not start an application: ${error?.message}`);
  const { data: sub, error: subErr } = await db
    .from("submissions")
    .insert({ vendor_id: v.id, version: 1, form_data: {}, source: "form" })
    .select("id, version, form_data, submitted_at")
    .single();
  if (subErr || !sub) throw new Error(`Could not start an application: ${subErr?.message}`);

  // Two requests can race here (e.g. a redirect and a prefetch both opening the form): both insert.
  // Everyone keeps the OLDEST draft; whoever created a newer one removes it again, so the account
  // ends up with exactly one draft and every request agrees which one.
  const { data: drafts } = await db.from("vendors").select("id, created_at").eq("owner_profile_id", ownerId).eq("status", "draft").order("created_at", { ascending: true });
  const winner = drafts?.[0]?.id ?? v.id;
  if (winner !== v.id) {
    await db.from("vendors").delete().eq("id", v.id);
    const { data: wsub } = await db.from("submissions").select("id, version, form_data, submitted_at").eq("vendor_id", winner).order("version", { ascending: false }).limit(1).single();
    if (wsub) return loadDraft(db, winner, wsub);
  }
  return loadDraft(db, v.id, sub);
}

async function requireDraft(db: Db, ownerId: string): Promise<Draft> {
  const state = await applicationState(db, ownerId);
  if (state.kind !== "draft") throw new DraftError("This application can't be edited any more.");
  return state.draft;
}

export type SaveDraftInput = {
  values: WizardValues;
  prefilledFrom?: Partial<Record<FieldKey, DocumentSlot>>;
  /** Only sent when the vendor has typed it twice and both match. */
  account?: { number: string; confirm: string };
  ifscConfirmed?: string | null;
};

/** Autosave. Returns when it was saved and the saved account ending (if any). */
export async function saveDraft(db: Db, ownerId: string, input: SaveDraftInput, now = new Date()): Promise<{ savedAt: string; accountLast4: string | null }> {
  const draft = await requireDraft(db, ownerId);
  const values: WizardValues = {};
  for (const k of FIELD_KEYS) if (k !== "bank.account_number" && typeof input.values[k] === "string") values[k] = input.values[k]!.slice(0, 500);

  let last4 = draft.accountLast4;
  if (input.account) {
    const r = validateAccountNumber(input.account.number, input.account.confirm);
    if (!r.ok) throw new DraftError(r.message, [{ key: "bank.account_number", error: r.message }]);
    const digits = r.details.normalized;
    await db.from("bank_accounts").delete().eq("vendor_id", draft.vendorId);
    const { error } = await db.from("bank_accounts").insert({
      vendor_id: draft.vendorId,
      holder_name: values["bank.holder_name"] || null,
      account_number_hash: hashAccountNumber(digits),
      account_number_encrypted: encryptAccountNumber(digits),
      account_last4: digits.slice(-4),
      ifsc: toSubmissionForm(values).bank.ifsc || null,
    });
    if (error) throw new Error(`Could not save bank account: ${error.message}`);
    last4 = digits.slice(-4);
  } else if (last4) {
    await db.from("bank_accounts").update({ holder_name: values["bank.holder_name"] || null, ifsc: toSubmissionForm(values).bank.ifsc || null }).eq("vendor_id", draft.vendorId);
  }

  const form = toSubmissionForm(values);
  const prefilled = Object.fromEntries(Object.entries(input.prefilledFrom ?? draft.prefilledFrom).filter(([k, s]) => (FIELD_KEYS as readonly string[]).includes(k) && (DOCUMENT_SLOTS as readonly string[]).includes(String(s))));
  const savedAt = now.toISOString();
  const formData = { ...formDataFromForm(form, last4), _meta: { prefilled_from: prefilled, saved_at: savedAt, ifsc_confirmed: input.ifscConfirmed === undefined ? draft.ifscConfirmed : input.ifscConfirmed, ...(draft.invite ? { invite: draft.invite } : {}) } satisfies Meta };
  const [{ error: vErr }, { error: sErr }] = await Promise.all([
    db.from("vendors").update(vendorFieldsFromForm(form)).eq("id", draft.vendorId).eq("owner_profile_id", ownerId),
    db.from("submissions").update({ form_data: formData, source: Object.keys(prefilled).length ? "mixed" : draft.documents.length ? "mixed" : "form" }).eq("id", draft.submissionId),
  ]);
  if (vErr || sErr) throw new Error(`Could not save: ${(vErr ?? sErr)!.message}`);
  return { savedAt, accountLast4: last4 };
}

/** Record a file the browser uploaded into <owner>/<draft submission>/… for one slot (replacing any earlier one). */
export async function attachDocument(db: Db, ownerId: string, rules: Rules, input: { slot: DocumentSlot; path: string }): Promise<DraftDocument> {
  if (!(DOCUMENT_SLOTS as readonly string[]).includes(input.slot)) throw new DraftError("Unknown document slot.");
  const draft = await requireDraft(db, ownerId);
  const checked = await checkUploadedObject(db, ownerId, input.path, rules, draft.submissionId);

  await removeSlot(db, draft, input.slot, checked.path);
  const { data, error } = await db
    .from("documents")
    .insert({
      submission_id: draft.submissionId,
      slot: input.slot,
      storage_path: checked.path,
      mime_type: checked.mimeType,
      size_bytes: checked.sizeBytes,
      sha256: checked.sha256,
      page_count: checked.pageCount,
      has_text_layer: checked.hasTextLayer,
      blur_score: checked.quality.blurScore,
    })
    .select("id, slot, storage_path, mime_type, size_bytes, page_count, blur_score, sha256, ai_reading")
    .single();
  if (error || !data) throw new Error(`Could not record the document: ${error?.message}`);
  return toDraftDocument(data as DocRow, { ok: checked.quality.ok, message: checked.quality.message });
}

async function removeSlot(db: Db, draft: Draft, slot: DocumentSlot, keepPath?: string) {
  const { data: old } = await db.from("documents").select("id, storage_path").eq("submission_id", draft.submissionId).eq("slot", slot);
  for (const o of old ?? []) {
    await db.from("documents").delete().eq("id", o.id);
    if (o.storage_path === keepPath) continue;
    // Only delete the stored file if no other document row (e.g. an earlier version) points at it.
    const { count } = await db.from("documents").select("id", { count: "exact", head: true }).eq("storage_path", o.storage_path);
    if (!count) await db.storage.from(BUCKET).remove([o.storage_path]);
  }
}

export async function removeDocument(db: Db, ownerId: string, slot: DocumentSlot) {
  const draft = await requireDraft(db, ownerId);
  await removeSlot(db, draft, slot);
}

/**
 * Smart upload: read the document once with the AI (classify + extract, same call as the pipeline),
 * store the reading against the file's sha256, and return the suggested form values.
 * Photos that fail the quality check are not sent to the AI (Assumption 21).
 */
export async function readDocumentForPrefill(
  db: Db,
  ai: DocumentAIProvider,
  ownerId: string,
  rules: Rules,
  documentId: string,
): Promise<{ prefill: PrefillResult | null; skipped?: "quality"; error?: string }> {
  const draft = await requireDraft(db, ownerId);
  const { data: doc } = await db.from("documents").select("id, slot, storage_path, mime_type, sha256, ai_reading, submission_id").eq("id", documentId).maybeSingle();
  if (!doc || doc.submission_id !== draft.submissionId) throw new DraftError("Document not found.");
  const slot = doc.slot as DocumentSlot;
  const min = rules.ai.low_confidence_below;

  const cached = doc.sha256 ? storedReadingFor(doc.ai_reading, doc.sha256) : null;
  if (cached) return { prefill: suggestionsFromReading(cached.reading, slot, min) };

  const { data: blob, error } = await db.storage.from(BUCKET).download(doc.storage_path);
  if (error || !blob) return { prefill: null, error: "We couldn't open the uploaded file." };
  const bytes = new Uint8Array(await blob.arrayBuffer());

  let input: { text: string; mimeType: string; name: string } | { bytes: Uint8Array; mimeType: string; name: string };
  let inputKind: StoredReading["input"];
  if (doc.mime_type === "application/pdf") {
    const info = await inspectPdf(bytes, rules.limits.max_pages_processed);
    // Never tell the model the slot (Assumption 15): a neutral name only.
    if (info.hasTextLayer) {
      input = { text: info.text, mimeType: "application/pdf", name: "document" };
      inputKind = "text layer";
    } else {
      input = { bytes: info.pageCount > rules.limits.max_pages_processed ? await firstPages(bytes, rules.limits.max_pages_processed) : bytes, mimeType: "application/pdf", name: "document" };
      inputKind = "image";
    }
  } else {
    const img = await inspectImage(bytes);
    if (!judgeQuality(img, rules.quality).ok) return { prefill: null, skipped: "quality" };
    input = { bytes: img.normalized, mimeType: "image/jpeg", name: "document" };
    inputKind = "image";
  }

  try {
    const r = await readDocument(ai, input);
    const stored: StoredReading = { sha256: doc.sha256 ?? "", reading: r.reading, model: r.meta.model, latencyMs: r.meta.latencyMs, readAt: new Date().toISOString(), input: inputKind };
    if (doc.sha256) await db.from("documents").update({ ai_reading: stored }).eq("id", doc.id);
    return { prefill: suggestionsFromReading(r.reading, slot, min) };
  } catch {
    // Fail safe: pre-fill is a convenience. The vendor types the fields; the pipeline reads the file again.
    return { prefill: null, error: "We couldn't read this document automatically right now. Please fill in the fields yourself — your upload is saved." };
  }
}

/**
 * What stands between the draft and a submission, in wizard order.
 *  - `fields`: hard errors (missing or malformed details) — always block.
 *  - `missingDocuments`: required documents not uploaded yet. The vendor may submit without them
 *    only by saying so explicitly; the checks then return a "What to fix" item asking for each one
 *    (E5: "missing incorporation certificate" → Pending → resubmit).
 */
export function draftProblems(draft: Draft, rules: Rules): { fields: { key: string; error: string }[]; missingDocuments: { key: string; error: string }[] } {
  const account = { number: "", confirm: "", savedLast4: draft.accountLast4 };
  const fields: { key: string; error: string }[] = [];
  for (const step of ["company", "tax", "bank"] as const) fields.push(...stepErrors(step, draft.values, rules, account));
  if (!draft.accountLast4 && !fields.some((o) => o.key === "bank.account_number")) fields.push({ key: "bank.account_number", error: "Enter your bank account number (twice)." });
  const have = new Set(draft.documents.map((d) => d.slot));
  const missingDocuments = requiredDocuments(rules, draft.values.entity_type)
    .filter((slot) => !have.has(slot as DocumentSlot))
    .map((slot) => ({ key: `doc:${slot}`, error: `Upload your ${SLOT_INFO[slot as DocumentSlot]?.label.toLowerCase() ?? slot}.` }));
  return { fields, missingDocuments };
}

/**
 * Submit the draft: final server-side checks, then the submission is sealed (submitted_at), the
 * vendor moves to `processing` and a run is created. Idempotent on `idempotencyKey`, so a double
 * click or a retried request returns the same run (Section 17).
 */
export async function submitDraft(db: Db, ownerId: string, rules: Rules, input: { idempotencyKey: string; maxPerHour?: number; acceptMissingDocuments?: boolean }, now = new Date()): Promise<{ runId: string; existing: boolean }> {
  const { data: dup } = await db.from("runs").select("id").eq("idempotency_key", input.idempotencyKey).maybeSingle();
  if (dup) return { runId: dup.id, existing: true };

  const draft = await requireDraft(db, ownerId);
  const { fields, missingDocuments } = draftProblems(draft, rules);
  if (fields.length) throw new DraftError("Some details are missing or need a fix.", [...fields, ...missingDocuments]);
  if (missingDocuments.length && !input.acceptMissingDocuments) {
    throw new DraftError("Some required documents aren't uploaded yet. Upload them, or confirm you'll send them later.", missingDocuments);
  }

  await assertSubmissionRate(db, draft.vendorId, input.maxPerHour ?? 5, now);
  await db.from("bank_accounts").update({ holder_name: draft.values["bank.holder_name"] ?? null, ifsc: toSubmissionForm(draft.values).bank.ifsc || null }).eq("vendor_id", draft.vendorId);
  const { error } = await db.from("submissions").update({ submitted_at: now.toISOString() }).eq("id", draft.submissionId).is("submitted_at", null);
  if (error) throw new Error(`Could not submit: ${error.message}`);
  await db.from("vendors").update({ status: "processing" }).eq("id", draft.vendorId);
  return createRun(db, { submissionId: draft.submissionId, trigger: "submit", idempotencyKey: input.idempotencyKey });
}

/** Section 13 rate limit: at most N submissions (first or resubmissions) per vendor per hour. */
export async function assertSubmissionRate(db: Db, vendorId: string, maxPerHour: number, now = new Date()) {
  const since = new Date(now.getTime() - 3_600_000).toISOString();
  const { count } = await db.from("submissions").select("id", { count: "exact", head: true }).eq("vendor_id", vendorId).gte("submitted_at", since);
  if ((count ?? 0) >= maxPerHour) throw new DraftError(`You've submitted ${maxPerHour} times in the last hour. Please wait a little before trying again.`);
}
