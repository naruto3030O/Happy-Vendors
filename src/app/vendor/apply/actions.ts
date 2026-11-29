"use server";

import { after } from "next/server";
import { getDocumentAI } from "@/lib/ai";
import { requireRole } from "@/lib/auth/session";
import { loadActiveRules } from "@/lib/config/active";
import { getAppSettings } from "@/lib/config/settings-cache";
import { runPipeline } from "@/lib/pipeline/orchestrator";
import { createAdminClient } from "@/lib/supabase/admin";
import { attachFixtureDocuments } from "@/lib/vendor/demo-fixtures";
import { BUCKET } from "@/lib/pipeline/stages/util";
import {
  applicationState,
  attachDocument,
  DraftError,
  readDocumentForPrefill,
  removeDocument,
  saveDraft,
  submitDraft,
  type DraftDocument,
  type SaveDraftInput,
} from "@/lib/vendor/draft";
import type { DocumentSlot, FieldKey, WizardValues } from "@/lib/vendor/form";
import type { PrefillResult } from "@/lib/vendor/prefill";
import { UploadRejected } from "@/lib/vendor/uploads";
import { FIXTURES } from "../../../../fixtures/definitions";

/**
 * Server actions behind the application wizard. Each one resolves the vendor from the session
 * (requireRole) and then works with the service-role client strictly on that vendor's own rows
 * (lib/vendor/draft.ts). Errors come back as plain-language messages, never stack traces.
 */
type Fail = { ok: false; error: string; issues?: { key: string; error: string }[] };

function failure(e: unknown, fallback: string): Fail {
  if (e instanceof DraftError) return { ok: false, error: e.message, issues: e.issues };
  if (e instanceof UploadRejected) return { ok: false, error: e.message };
  console.error(fallback, e);
  return { ok: false, error: fallback };
}

export async function saveDraftAction(input: SaveDraftInput): Promise<{ ok: true; savedAt: string; accountLast4: string | null } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/apply");
  try {
    return { ok: true, ...(await saveDraft(createAdminClient(), me.id, input)) };
  } catch (e) {
    return failure(e, "We couldn't save just now. We'll keep trying.");
  }
}

export async function attachDocumentAction(input: { slot: DocumentSlot; path: string }): Promise<{ ok: true; doc: DraftDocument } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/apply");
  const db = createAdminClient();
  try {
    const { rules } = await loadActiveRules(db);
    return { ok: true, doc: await attachDocument(db, me.id, rules, input) };
  } catch (e) {
    return failure(e, "We couldn't save this document. Please try uploading it again.");
  }
}

export async function removeDocumentAction(slot: DocumentSlot): Promise<{ ok: true } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/apply");
  try {
    await removeDocument(createAdminClient(), me.id, slot);
    return { ok: true };
  } catch (e) {
    return failure(e, "We couldn't remove this document. Please try again.");
  }
}

export async function readDocumentAction(documentId: string): Promise<{ ok: true; prefill: PrefillResult | null; skipped?: "quality"; error?: string } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/apply");
  const db = createAdminClient();
  try {
    const { rules } = await loadActiveRules(db);
    return { ok: true, ...(await readDocumentForPrefill(db, getDocumentAI(), me.id, rules, documentId)) };
  } catch (e) {
    return failure(e, "We couldn't read this document automatically. Please fill in the fields yourself.");
  }
}

export async function submitApplicationAction(idempotencyKey: string, acceptMissingDocuments = false): Promise<{ ok: true; runId: string } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/apply");
  const db = createAdminClient();
  let runId: string;
  let existing: boolean;
  try {
    const { rules } = await loadActiveRules(db);
    // Required documents are mandatory. Only the demo (admin demo mode on) may submit without them,
    // so E5 "missing incorporation certificate" can be shown from the browser.
    const allowMissing = acceptMissingDocuments === true && (await getAppSettings()).demo_mode;
    ({ runId, existing } = await submitDraft(db, me.id, rules, { idempotencyKey: String(idempotencyKey).slice(0, 100), acceptMissingDocuments: allowMissing }));
  } catch (e) {
    return failure(e, "We couldn't submit your application. Please try again.");
  }
  // Run the 14 stages after responding, so the vendor isn't held for ~20 s.
  if (!existing) {
    after(async () => {
      try {
        await runPipeline(createAdminClient(), runId);
      } catch (e) {
        console.error(`Pipeline run ${runId} failed`, e);
      }
    });
  }
  return { ok: true, runId };
}

/**
 * Demo mode only: fill the TYPED fields from a Section 18 fixture, so an edge case that depends on
 * what was typed (E1 PAN, E4 GSTIN, E6 address…) can be reproduced from the browser. Documents are
 * still uploaded by hand from fixtures/.
 */
export async function loadSampleAction(fixtureId: string): Promise<{ ok: true; values: WizardValues; accountNumber: string; files: { slot: string; path: string }[] } | Fail> {
  await requireRole(["vendor"], "/vendor/apply");
  if (!(await getAppSettings()).demo_mode) return { ok: false, error: "Sample data is only available in demo mode." };
  const fx = FIXTURES.find((f) => f.id === fixtureId);
  if (!fx) return { ok: false, error: "Unknown sample." };
  const f = fx.form as unknown as Record<string, unknown> & { bank: { holder_name: string; ifsc: string; account_number: string } };
  const values: WizardValues = {};
  for (const [k, v] of Object.entries(f)) if (k !== "bank" && (typeof v === "string" || typeof v === "number")) values[k as FieldKey] = String(v);
  values["bank.holder_name"] = f.bank.holder_name;
  values["bank.ifsc"] = f.bank.ifsc;
  return { ok: true, values, accountNumber: f.bank.account_number, files: [
      ...fx.documents.map((d) => ({ slot: d.slot, path: `fixtures/${d.path}` })),
      // For the fix step afterwards (E5): what to upload from "What to fix".
      ...(fx.resubmit?.documents ?? []).map((d) => ({ slot: `${d.slot} (when asked to fix)`, path: `fixtures/${d.path}` })),
    ] };
}

/**
 * Demo mode only: put a test case's documents into this supplier's draft, as if uploaded from the
 * browser. `recorded` attaches the stored real AI reading of each file (no API request).
 */
export async function attachSampleDocumentsAction(fixtureId: string, recorded: boolean): Promise<{ ok: true; docs: DraftDocument[] } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/apply");
  if (!(await getAppSettings()).demo_mode) return { ok: false, error: "Test cases are only available in demo mode." };
  const db = createAdminClient();
  try {
    const state = await applicationState(db, me.id);
    if (state.kind !== "draft") return { ok: false, error: "This application can't be edited any more." };
    const { rules } = await loadActiveRules(db);
    return { ok: true, docs: await attachFixtureDocuments(db, me.id, rules, state.draft, String(fixtureId), { recorded: recorded === true }) };
  } catch (e) {
    return failure(e, "We couldn't load the test case's documents.");
  }
}

/** A 5-minute link to one of this supplier's own draft documents ("View" on the review step). */
export async function viewDocumentAction(documentId: string): Promise<{ ok: true; url: string } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/apply");
  const db = createAdminClient();
  const state = await applicationState(db, me.id);
  if (state.kind !== "draft") return { ok: false, error: "This application can't be viewed here." };
  const { data: doc } = await db.from("documents").select("storage_path, submission_id").eq("id", String(documentId)).maybeSingle();
  if (!doc || doc.submission_id !== state.draft.submissionId) return { ok: false, error: "Document not found." };
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(doc.storage_path, 300);
  if (error || !data) return { ok: false, error: "We couldn't open this document just now." };
  return { ok: true, url: data.signedUrl };
}
