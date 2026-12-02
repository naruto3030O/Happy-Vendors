/**
 * "What to fix" (Section 14 vendor portal, E5).
 *
 * The list the vendor sees comes ONLY from the vendor-facing message we already sent them
 * (messages.items: template text keyed by check code, Section 10). Internal finding messages are
 * never read here. fixScope() — what the latest run actually asked for — decides what may change;
 * everything else stays locked (Assumption 29).
 */
import { fixActionLabel, fixRoute, secondaryLabel, type FixTarget as RouteTarget } from "@/lib/pipeline/fix-route";
import { createRun } from "@/lib/pipeline/orchestrator";
import type { Db, Rules } from "@/lib/pipeline/types";
import { fixScope, resubmit, type ResubmitChanges, type UploadedFile } from "@/lib/submissions/resubmit";
import type { Slot } from "@/lib/submissions/service";
import { validateAccountNumber } from "@/lib/validators";
import { assertSubmissionRate, DraftError } from "./draft";
import { DOCUMENT_SLOTS, FIELD_KEYS, fieldIssue, fromFormData, toSubmissionForm, type DocumentSlot, type FieldKey, type RulesForForm, type WizardValues } from "./form";
import { checkUploadedObject, displayName } from "./uploads";

export type FixTarget = { kind: "field"; key: FieldKey } | { kind: "slot"; slot: DocumentSlot };
export type FixItem = {
  id: string;
  checkCode: string;
  /** What to do, e.g. "Correct account number" (fix-route.ts). */
  label: string;
  message: string;
  /** The editor "Fix" opens: the field for typed values, the upload for documents. */
  target: FixTarget | null;
  /** Offered underneath, e.g. "Or replace the cheque". */
  secondary: FixTarget | null;
  secondaryLabel: string | null;
  /** Duplicate GSTIN: the vendor may need help rather than a correction. */
  help: boolean;
};

export type FixView = {
  vendorId: string;
  submissionId: string;
  version: number;
  subject: string | null;
  items: FixItem[];
  /** Current values of the fields the vendor may change (and of entity type / state for context). */
  values: WizardValues;
  accountLast4: string | null;
  documents: { slot: DocumentSlot; fileName: string }[];
  allowedFields: FieldKey[];
  allowedSlots: DocumentSlot[];
};

export const targetId = (t: FixTarget) => (t.kind === "field" ? t.key : `doc:${t.slot}`);

export async function getFixView(db: Db, ownerId: string): Promise<FixView | null> {
  // The latest application waiting for fixes (a demo supplier may also have a newer draft).
  const { data: vendor } = await db.from("vendors").select("id, status").eq("owner_profile_id", ownerId).eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!vendor) return null;
  const { data: sub } = await db.from("submissions").select("id, version, form_data").eq("vendor_id", vendor.id).order("version", { ascending: false }).limit(1).maybeSingle();
  if (!sub) return null;
  const scope = await fixScope(db, sub.id);
  const allowedFields = [...scope.fields].filter((f): f is FieldKey => (FIELD_KEYS as readonly string[]).includes(f));
  const allowedSlots = [...scope.slots].filter((s): s is DocumentSlot => (DOCUMENT_SLOTS as readonly string[]).includes(s));

  const { data: msg } = scope.runId
    ? await db.from("messages").select("subject, items").eq("vendor_id", vendor.id).eq("run_id", scope.runId).eq("channel", "portal").order("sent_at", { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const rawItems = ((msg?.items ?? []) as { check_code?: string; field?: string | null; slot?: string | null; message?: string }[]).filter((i) => i.message);
  const allowed = (t: RouteTarget | null): FixTarget | null =>
    !t ? null : t.kind === "slot" ? (allowedSlots.includes(t.slot as DocumentSlot) ? { kind: "slot", slot: t.slot as DocumentSlot } : null) : allowedFields.includes(t.key as FieldKey) ? { kind: "field", key: t.key as FieldKey } : null;
  const items: FixItem[] = rawItems.map((i, n) => {
    const code = i.check_code ?? "";
    const route = fixRoute({ check_code: code, field: i.field, slot: i.slot });
    let target = allowed(route.primary);
    let secondary = allowed(route.secondary);
    if (!target && secondary) [target, secondary] = [secondary, null];
    return {
      id: target ? targetId(target) : `item-${n}`,
      checkCode: code,
      label: fixActionLabel(code, { primary: target, secondary }),
      message: i.message!,
      target,
      secondary,
      secondaryLabel: secondary ? secondaryLabel(secondary) : null,
      help: code === "DUPLICATE_APPLICATION",
    };
  });

  const [{ data: bank }, { data: docs }] = await Promise.all([
    db.from("bank_accounts").select("account_last4").eq("vendor_id", vendor.id).limit(1).maybeSingle(),
    db.from("documents").select("slot, storage_path").eq("submission_id", sub.id).order("created_at"),
  ]);
  return {
    vendorId: vendor.id,
    submissionId: sub.id,
    version: sub.version,
    subject: msg?.subject ?? null,
    items,
    values: fromFormData(sub.form_data),
    accountLast4: (bank?.account_last4 as string | null) ?? null,
    documents: (docs ?? []).map((d) => ({ slot: d.slot as DocumentSlot, fileName: displayName(d.storage_path) })),
    allowedFields,
    allowedSlots,
  };
}

/** Check a replacement file uploaded into <owner>/<current submission>/… for a slot on the fix list. */
export async function stageFixUpload(db: Db, ownerId: string, rules: Rules, input: { slot: DocumentSlot; path: string }) {
  const view = await getFixView(db, ownerId);
  if (!view) throw new DraftError("There's nothing to fix on this application right now.");
  if (!view.allowedSlots.includes(input.slot)) throw new DraftError("That document isn't on your fix list.");
  const c = await checkUploadedObject(db, ownerId, input.path, rules, view.submissionId);
  return { slot: input.slot, path: c.path, fileName: displayName(c.path), pageCount: c.pageCount, quality: c.quality };
}

export type FixSubmission = {
  values: WizardValues;
  account?: { number: string; confirm: string };
  /** Storage paths returned by stageFixUpload, per slot. Re-checked here; client metadata is never trusted. */
  staged: { slot: DocumentSlot; path: string }[];
  idempotencyKey: string;
};

export async function submitFixes(db: Db, ownerId: string, rules: Rules, input: FixSubmission, now = new Date()): Promise<{ runId: string; existing: boolean; version: number }> {
  const { data: dup } = await db.from("runs").select("id").eq("idempotency_key", input.idempotencyKey).maybeSingle();
  if (dup) return { runId: dup.id, existing: true, version: 0 };
  const view = await getFixView(db, ownerId);
  if (!view) throw new DraftError("There's nothing to fix on this application right now.");

  // Only fields on the list; validate each the same way the wizard does.
  const merged: WizardValues = { ...view.values };
  const changedKeys: FieldKey[] = [];
  for (const k of view.allowedFields) {
    if (k === "bank.account_number") continue;
    const v = input.values[k];
    if (typeof v === "string" && v !== (view.values[k] ?? "")) {
      merged[k] = v;
      changedKeys.push(k);
    }
  }
  const issues = changedKeys.map((k) => ({ key: k, error: fieldIssue(k, merged, rules as unknown as RulesForForm).error })).filter((x): x is { key: FieldKey; error: string } => !!x.error);
  if (input.account) {
    const r = validateAccountNumber(input.account.number, input.account.confirm);
    if (!r.ok) issues.push({ key: "bank.account_number", error: r.message });
  }
  if (issues.length) throw new DraftError("Some details need a fix.", issues);

  const normal = toSubmissionForm(merged, input.account?.number ?? "");
  const form: NonNullable<ResubmitChanges["form"]> = {};
  const bank: NonNullable<NonNullable<ResubmitChanges["form"]>["bank"]> = {};
  for (const k of changedKeys) {
    if (k === "bank.holder_name") bank.holder_name = normal.bank.holder_name;
    else if (k === "bank.ifsc") bank.ifsc = normal.bank.ifsc;
    else (form as Record<string, unknown>)[k] = (normal as unknown as Record<string, unknown>)[k];
  }
  if (input.account && view.allowedFields.includes("bank.account_number")) bank.account_number = normal.bank.account_number;
  if (Object.keys(bank).length) form.bank = bank;

  const uploaded: UploadedFile[] = [];
  for (const s of input.staged) {
    if (!view.allowedSlots.includes(s.slot)) throw new DraftError("That document isn't on your fix list.");
    const c = await checkUploadedObject(db, ownerId, s.path, rules, view.submissionId);
    uploaded.push({ slot: s.slot as Slot, storage_path: c.path, mime_type: c.mimeType, size_bytes: c.sizeBytes, sha256: c.sha256, page_count: c.pageCount });
  }

  await assertSubmissionRate(db, view.vendorId, 5, now);
  const res = await resubmit(db, { ownerProfileId: ownerId, vendorId: view.vendorId, form, files: [], uploaded });
  const run = await createRun(db, { submissionId: res.submissionId, trigger: "resubmit", idempotencyKey: input.idempotencyKey });
  return { ...run, version: res.version };
}
