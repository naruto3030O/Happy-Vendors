/**
 * Turn a vendor's form + files into: vendor row, encrypted bank account, versioned submission,
 * uploaded documents. Shared by the vendor upload page and `npm run run:fixture`.
 *
 * Runs with the service-role client; callers MUST have authorised the owner first
 * (the server action checks the signed-in vendor; the fixture script is local-only).
 *
 * The full account number is never stored in plaintext: form_data keeps only the last 4,
 * bank_accounts keeps AES-GCM ciphertext + a keyed hash for duplicate detection.
 */
import { encryptAccountNumber, hashAccountNumber } from "@/lib/crypto/bank";
import { sanitizeId, validateAccountNumber } from "@/lib/validators";
import type { Db } from "@/lib/pipeline/types";
import { BUCKET } from "@/lib/pipeline/stages/util";

export const SLOTS = ["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate", "msme_certificate", "other"] as const;
export type Slot = (typeof SLOTS)[number];

export type SubmissionForm = {
  legal_name: string;
  trade_name?: string;
  entity_type: string;
  gstin: string;
  pan: string;
  cin_or_llpin?: string;
  address_line: string;
  city: string;
  state: string;
  pincode: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  website?: string;
  expected_annual_spend_inr?: number | null;
  category?: string;
  /** Optional MSME (Udyam) details (Phase 7.5). */
  udyam_number?: string | null;
  msme_class_claimed?: "micro" | "small" | "medium" | null;
  bank: { holder_name: string; account_number: string; ifsc: string };
};

export type UploadFile = { slot: Slot; fileName: string; bytes: Uint8Array; contentType: string };

const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/heif": "heic" };

/** Columns of the vendors row, from the form (IDs sanitised, empty strings → null). */
export function vendorFieldsFromForm(f: SubmissionForm) {
  return {
    legal_name: f.legal_name || null,
    trade_name: f.trade_name || null,
    entity_type: f.entity_type || null,
    gstin: sanitizeId(f.gstin) || null,
    pan: sanitizeId(f.pan) || null,
    cin_or_llpin: f.cin_or_llpin?.trim() || null,
    address_line: f.address_line || null,
    city: f.city || null,
    state: f.state || null,
    pincode: f.pincode || null,
    contact_name: f.contact_name || null,
    contact_email: f.contact_email?.trim().toLowerCase() || null,
    contact_phone: f.contact_phone || null,
    website: f.website || null,
    expected_annual_spend_inr: f.expected_annual_spend_inr ?? null,
    category: f.category || null,
    udyam_number: f.udyam_number || null,
    msme_class_claimed: f.msme_class_claimed || null,
  };
}

/** submissions.form_data: what the vendor typed, except the account number (last 4 only, Assumption 18). */
export function formDataFromForm(f: SubmissionForm, accountLast4: string | null | undefined) {
  const { bank, ...rest } = f;
  return {
    ...rest,
    gstin: sanitizeId(f.gstin),
    pan: sanitizeId(f.pan),
    bank: { holder_name: bank.holder_name, ifsc: sanitizeId(bank.ifsc), account_last4: accountLast4 || undefined },
  };
}

export async function createSubmission(
  db: Db,
  input: { ownerProfileId: string; vendorId?: string; form: SubmissionForm; files: UploadFile[] },
): Promise<{ vendorId: string; submissionId: string; version: number }> {
  const f = input.form;
  const acct = validateAccountNumber(f.bank.account_number);
  // Malformed numbers are still stored (hashed) so the pipeline can report them; only digits are kept.
  const accountDigits = f.bank.account_number.replace(/\D/g, "");

  const vendorFields = vendorFieldsFromForm(f);

  let vendorId = input.vendorId;
  if (vendorId) {
    const { error } = await db.from("vendors").update(vendorFields).eq("id", vendorId).eq("owner_profile_id", input.ownerProfileId);
    if (error) throw new Error(`Could not update vendor: ${error.message}`);
  } else {
    const { data, error } = await db
      .from("vendors")
      .insert({ ...vendorFields, owner_profile_id: input.ownerProfileId, status: "draft" })
      .select("id")
      .single();
    if (error) throw new Error(`Could not create vendor: ${error.message}`);
    vendorId = data.id;
  }

  // One current bank account per vendor.
  await db.from("bank_accounts").delete().eq("vendor_id", vendorId);
  if (accountDigits) {
    const { error } = await db.from("bank_accounts").insert({
      vendor_id: vendorId,
      holder_name: f.bank.holder_name || null,
      account_number_hash: hashAccountNumber(accountDigits),
      account_number_encrypted: encryptAccountNumber(accountDigits),
      account_last4: accountDigits.length >= 4 ? accountDigits.slice(-4) : null,
      ifsc: sanitizeId(f.bank.ifsc) || null,
    });
    if (error) throw new Error(`Could not store bank account: ${error.message}`);
  }

  const { data: last } = await db.from("submissions").select("version").eq("vendor_id", vendorId).order("version", { ascending: false }).limit(1).maybeSingle();
  const version = (last?.version ?? 0) + 1;
  const formData = formDataFromForm(f, acct.details.last4 ?? accountDigits.slice(-4));
  const { data: sub, error: subErr } = await db
    .from("submissions")
    .insert({ vendor_id: vendorId, version, form_data: formData, source: input.files.length ? "mixed" : "form" })
    .select("id")
    .single();
  if (subErr) throw new Error(`Could not create submission: ${subErr.message}`);

  for (const file of input.files) await uploadDocument(db, input.ownerProfileId, sub.id, file);

  await db.from("submissions").update({ submitted_at: new Date().toISOString() }).eq("id", sub.id);
  await db.from("vendors").update({ status: "processing" }).eq("id", vendorId);
  return { vendorId: vendorId!, submissionId: sub.id, version };
}

/** Store one uploaded file in the private bucket and record it. Path: <owner>/<submission>/<slot>.<ext> (Assumption 14). */
export async function uploadDocument(db: Db, ownerProfileId: string, submissionId: string, file: UploadFile) {
  const ext = EXT[file.contentType] ?? file.fileName.split(".").pop()?.toLowerCase() ?? "bin";
  const path = `${ownerProfileId}/${submissionId}/${file.slot}.${ext}`;
  // Retry transient network failures ("fetch failed"); the upload is idempotent (upsert on the same path).
  let upErr: { message: string } | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    ({ error: upErr } = await db.storage.from(BUCKET).upload(path, file.bytes, { contentType: file.contentType || "application/octet-stream", upsert: true }));
    if (!upErr || !/fetch failed|network|ECONNRESET|ETIMEDOUT|socket/i.test(upErr.message)) break;
    await new Promise((r) => setTimeout(r, 500 * attempt));
  }
  if (upErr) throw new Error(`Upload failed for ${file.slot}: ${upErr.message}`);
  const { error: docErr } = await db.from("documents").insert({
    submission_id: submissionId,
    slot: file.slot,
    storage_path: path,
    mime_type: file.contentType || null,
    size_bytes: file.bytes.length,
  });
  if (docErr) throw new Error(`Could not record document ${file.slot}: ${docErr.message}`);
}
