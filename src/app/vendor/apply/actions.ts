"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createRun, runPipeline } from "@/lib/pipeline/orchestrator";
import { createSubmission, SLOTS, type Slot, type SubmissionForm, type UploadFile } from "@/lib/submissions/service";

export type ApplyState = { error?: string };

const ALLOWED = new Set(["application/pdf", "image/jpeg", "image/png", "image/heic", "image/heif"]);
const MAX = 10 * 1024 * 1024;

function str(fd: FormData, k: string) {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Phase 3 test upload: authorise the signed-in vendor, store the submission, create a run and
 * run the pipeline AFTER responding (so the browser isn't held for ~20 s).
 * Writes use the service role, scoped explicitly to this vendor's own rows.
 */
export async function submitApplication(_prev: ApplyState, fd: FormData): Promise<ApplyState> {
  const profile = await requireRole(["vendor"], "/vendor/apply");
  const db = createAdminClient();

  const idempotencyKey = str(fd, "idempotency_key");
  if (idempotencyKey) {
    const { data: dup } = await db.from("runs").select("id").eq("idempotency_key", idempotencyKey).maybeSingle();
    if (dup) redirect("/vendor?submitted=1"); // double-click / resubmit of the same form
  }

  if (str(fd, "account_number").replace(/\D/g, "") !== str(fd, "account_number_confirm").replace(/\D/g, "")) {
    return { error: "The two bank account numbers don't match." };
  }

  const files: UploadFile[] = [];
  for (const slot of SLOTS) {
    const f = fd.get(`file_${slot}`);
    if (!(f instanceof File) || f.size === 0) continue;
    if (f.size > MAX) return { error: `${f.name} is larger than 10 MB.` };
    if (f.type && !ALLOWED.has(f.type)) return { error: `${f.name}: please upload a PDF, JPG, PNG or HEIC file.` };
    files.push({ slot: slot as Slot, fileName: f.name, bytes: new Uint8Array(await f.arrayBuffer()), contentType: f.type || "application/octet-stream" });
  }

  // One application per vendor account: reuse it while it's a draft or waiting on the vendor.
  const { data: existing } = await db
    .from("vendors")
    .select("id, status")
    .eq("owner_profile_id", profile.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing && ["processing", "needs_review"].includes(existing.status)) {
    return { error: "Your application is already being checked. You'll be able to update it if we ask for changes." };
  }
  const resubmit = existing?.status === "pending";
  const vendorId = existing && ["draft", "pending"].includes(existing.status) ? existing.id : undefined;

  const spend = Number(str(fd, "expected_annual_spend_inr").replace(/[^\d.]/g, ""));
  const form: SubmissionForm = {
    legal_name: str(fd, "legal_name"),
    trade_name: str(fd, "trade_name"),
    entity_type: str(fd, "entity_type"),
    gstin: str(fd, "gstin"),
    pan: str(fd, "pan"),
    cin_or_llpin: str(fd, "cin_or_llpin"),
    address_line: str(fd, "address_line"),
    city: str(fd, "city"),
    state: str(fd, "state"),
    pincode: str(fd, "pincode"),
    contact_name: str(fd, "contact_name"),
    contact_email: str(fd, "contact_email"),
    contact_phone: str(fd, "contact_phone"),
    website: str(fd, "website"),
    expected_annual_spend_inr: Number.isFinite(spend) && spend > 0 ? spend : null,
    category: str(fd, "category"),
    bank: { holder_name: str(fd, "holder_name"), account_number: str(fd, "account_number"), ifsc: str(fd, "ifsc") },
  };

  let runId: string;
  try {
    const { submissionId } = await createSubmission(db, { ownerProfileId: profile.id, vendorId, form, files });
    ({ runId } = await createRun(db, { submissionId, trigger: resubmit ? "resubmit" : "submit", idempotencyKey: idempotencyKey || undefined }));
  } catch (e) {
    console.error("submitApplication failed", e);
    return { error: "We couldn't save your application. Please try again." };
  }

  after(async () => {
    try {
      await runPipeline(createAdminClient(), runId);
    } catch (e) {
      console.error(`Pipeline run ${runId} failed`, e);
    }
  });
  redirect("/vendor?submitted=1");
}
