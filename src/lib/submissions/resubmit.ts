/**
 * Resubmission after "What to fix" (E5, Section 16).
 *
 * The vendor changes ONLY the items behind the fixable findings of the latest run; everything else
 * stays locked. The previous submission's documents that weren't replaced are carried over (same
 * stored file, new document row), so the pipeline re-checks the whole application, but the vendor
 * re-enters nothing.
 */
import { fixRoute } from "@/lib/pipeline/fix-route";
import { encryptAccountNumber, hashAccountNumber } from "@/lib/crypto/bank";
import type { Db } from "@/lib/pipeline/types";
import { sanitizeId } from "@/lib/validators";
import { uploadDocument, type Slot, type SubmissionForm, type UploadFile } from "./service";

export type FixScope = {
  runId: string | null;
  /** Form fields the vendor may change ("gstin", "bank.ifsc", …). */
  fields: Set<string>;
  /** Document slots the vendor may re-upload. */
  slots: Set<string>;
};

/** Exactly what the latest run asked the vendor to fix. */
export async function fixScope(db: Db, submissionId: string): Promise<FixScope> {
  const { data: run } = await db.from("runs").select("id").eq("submission_id", submissionId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const scope: FixScope = { runId: run?.id ?? null, fields: new Set(), slots: new Set() };
  if (!run) return scope;
  const { data: findings } = await db.from("findings").select("check_code, severity, field, evidence").eq("run_id", run.id).eq("severity", "fixable");
  for (const f of findings ?? []) {
    // Same routing as the vendor's fix list (pipeline/fix-route.ts): the field editor for typed
    // values, the upload for documents, and the evidence document as a secondary option.
    const route = fixRoute({ check_code: f.check_code, field: f.field, slot: (f.evidence as { slot?: string } | null)?.slot });
    for (const t of [route.primary, route.secondary]) {
      if (t?.kind === "slot") scope.slots.add(t.slot);
      else if (t?.kind === "field") scope.fields.add(t.key);
    }
  }
  return scope;
}

/** A replacement file the vendor's browser already uploaded to Storage and the server checked (vendor/uploads.ts). */
export type UploadedFile = { slot: Slot; storage_path: string; mime_type: string; size_bytes: number; sha256: string; page_count?: number | null };

export type ResubmitChanges = {
  form?: Partial<Omit<SubmissionForm, "bank">> & { bank?: Partial<SubmissionForm["bank"]> };
  files: UploadFile[];
  /** Pre-uploaded replacements (the vendor portal). Paths must be inside the owner's own folder. */
  uploaded?: UploadedFile[];
};

export type ResubmitResult = {
  vendorId: string;
  submissionId: string;
  version: number;
  carriedOver: string[];
  replaced: string[];
  changedFields: string[];
};

export class LockedItemError extends Error {
  constructor(readonly items: string[]) {
    super(`Only the items in "What to fix" can be changed. Not on the list: ${items.join(", ")}.`);
    this.name = "LockedItemError";
  }
}

export async function resubmit(db: Db, input: { ownerProfileId: string; vendorId: string } & ResubmitChanges): Promise<ResubmitResult> {
  const { data: vendor } = await db.from("vendors").select("id, status, owner_profile_id").eq("id", input.vendorId).maybeSingle();
  if (!vendor || vendor.owner_profile_id !== input.ownerProfileId) throw new Error("Vendor not found");
  if (vendor.status !== "pending") throw new Error(`Only an application waiting for fixes can be resubmitted (status is ${vendor.status}).`);

  const { data: prev } = await db.from("submissions").select("id, version, form_data").eq("vendor_id", input.vendorId).order("version", { ascending: false }).limit(1).maybeSingle();
  if (!prev) throw new Error("No earlier submission to fix");
  const scope = await fixScope(db, prev.id);

  // What actually changed (unchanged values sent back by a form don't count).
  const old = (prev.form_data ?? {}) as Record<string, unknown> & { bank?: Record<string, unknown> };
  const form = (input.form ?? {}) as Record<string, unknown>;
  const bank = input.form?.bank ?? {};
  const changed: string[] = Object.keys(form).filter((k) => k !== "bank" && String(form[k] ?? "") !== String(old[k] ?? ""));
  if (bank.holder_name !== undefined && bank.holder_name !== old.bank?.holder_name) changed.push("bank.holder_name");
  if (bank.ifsc !== undefined && sanitizeId(bank.ifsc) !== old.bank?.ifsc) changed.push("bank.ifsc");
  if (bank.account_number !== undefined) changed.push("bank.account_number");

  const uploaded = input.uploaded ?? [];
  for (const u of uploaded) {
    if (!u.storage_path.startsWith(`${input.ownerProfileId}/`) || u.storage_path.includes("..")) throw new Error("That file can't be used.");
  }
  const newSlots = [...input.files.map((f) => f.slot), ...uploaded.map((u) => u.slot)];
  const locked = [...changed.filter((f) => !scope.fields.has(f)), ...newSlots.filter((s) => !scope.slots.has(s))];
  if (locked.length) throw new LockedItemError(locked);
  if (!changed.length && !newSlots.length) throw new Error("Nothing was changed.");

  // Vendor row: typed fields.
  const vendorPatch: Record<string, unknown> = {};
  for (const k of changed.filter((f) => !f.startsWith("bank."))) vendorPatch[k] = ["gstin", "pan"].includes(k) ? sanitizeId(String(form[k])) : form[k];
  if (Object.keys(vendorPatch).length) await db.from("vendors").update(vendorPatch).eq("id", input.vendorId);

  // Bank row: holder / IFSC / account number (encrypted + keyed hash, never plaintext).
  let last4 = old.bank?.account_last4 as string | undefined;
  const bankPatch: Record<string, unknown> = {};
  if (changed.includes("bank.holder_name")) bankPatch.holder_name = bank.holder_name;
  if (changed.includes("bank.ifsc")) bankPatch.ifsc = sanitizeId(bank.ifsc!);
  if (changed.includes("bank.account_number")) {
    const digits = bank.account_number!.replace(/\D/g, "");
    last4 = digits.slice(-4);
    Object.assign(bankPatch, { account_number_hash: hashAccountNumber(digits), account_number_encrypted: encryptAccountNumber(digits), account_last4: last4 });
  }
  if (Object.keys(bankPatch).length) await db.from("bank_accounts").update(bankPatch).eq("vendor_id", input.vendorId);

  const formData = {
    ...old,
    ...vendorPatch,
    bank: {
      ...old.bank,
      ...(bankPatch.holder_name !== undefined ? { holder_name: bankPatch.holder_name } : {}),
      ...(bankPatch.ifsc !== undefined ? { ifsc: bankPatch.ifsc } : {}),
      account_last4: last4,
    },
  };
  const version = (prev.version as number) + 1;
  const { data: sub, error: subErr } = await db
    .from("submissions")
    .insert({ vendor_id: input.vendorId, version, form_data: formData, source: newSlots.length ? "mixed" : "form" })
    .select("id")
    .single();
  if (subErr || !sub) throw new Error(`Could not create submission: ${subErr?.message}`);

  const replaced = new Set(newSlots);
  const { data: prevDocs } = await db.from("documents").select("slot, storage_path, mime_type, size_bytes, sha256, page_count, ai_reading").eq("submission_id", prev.id).order("created_at");
  const carriedOver: string[] = [];
  for (const d of prevDocs ?? []) {
    if (replaced.has(d.slot)) continue;
    const { error } = await db
      .from("documents")
      // Same stored file → the reading taken at upload (if any) still applies; the pipeline re-checks its sha256.
      .insert({ submission_id: sub.id, slot: d.slot, storage_path: d.storage_path, mime_type: d.mime_type, size_bytes: d.size_bytes, sha256: d.sha256, page_count: d.page_count, ai_reading: d.ai_reading ?? null });
    if (error) throw new Error(`Could not carry over ${d.slot}: ${error.message}`);
    carriedOver.push(d.slot);
  }
  for (const file of input.files) await uploadDocument(db, input.ownerProfileId, sub.id, file);
  for (const u of uploaded) {
    const { error } = await db.from("documents").insert({ submission_id: sub.id, slot: u.slot, storage_path: u.storage_path, mime_type: u.mime_type, size_bytes: u.size_bytes, sha256: u.sha256, page_count: u.page_count ?? null });
    if (error) throw new Error(`Could not record ${u.slot}: ${error.message}`);
  }

  await db.from("submissions").update({ submitted_at: new Date().toISOString() }).eq("id", sub.id);
  await db.from("vendors").update({ status: "processing" }).eq("id", input.vendorId);
  return { vendorId: input.vendorId, submissionId: sub.id, version, carriedOver, replaced: [...replaced], changedFields: changed };
}
