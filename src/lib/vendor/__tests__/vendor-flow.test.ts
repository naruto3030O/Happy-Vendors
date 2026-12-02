/**
 * Phase 6 vendor flow, end to end on the in-memory database:
 *   smart upload pre-fill (recorded real readings) → autosave → submit → pipeline reuses the upload
 *   reading (no second AI call) → "What to fix" → targeted resubmission → email delivery records.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DocumentAIProvider, ExtractRequest, ExtractResponse } from "@/lib/ai";
import type { Recording } from "@/lib/ai/recorded";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { inspectImage } from "@/lib/pipeline/files";
import { runPipeline } from "@/lib/pipeline/orchestrator";
import type { Db, Rules } from "@/lib/pipeline/types";
import { MemoryDb } from "@/lib/testing/memory-db";
import { getFixture } from "../../../../fixtures/definitions";
import { offlineIfscLookup } from "../../../../fixtures/runner";
import { seedReferenceData } from "../../../../fixtures/seed-reference";
import { isReservedAddress, sendEmail } from "@/lib/email/send";
import { renderVendorEmail } from "@/lib/email/vendor-message";
import { attachDocument, DraftError, ensureDraft, readDocumentForPrefill, saveDraft, submitDraft, applicationState } from "../draft";
import { getFixView, stageFixUpload, submitFixes } from "../fix";
import { fieldIssue, toSubmissionForm, type DocumentSlot, type WizardValues } from "../form";
import { ANALYSIS_WIDTH, laplacianVariance } from "../image-quality";
import { applicableSuggestions, entityFromConstitution, splitIndianAddress, suggestionsFromReading } from "../prefill";

const FX = path.join(process.cwd(), "fixtures");
const rec = (p: string) => JSON.parse(fs.readFileSync(path.join(FX, `${p}.ai.json`), "utf8")) as Recording;
const rules = DEFAULT_RULES as unknown as Rules;

const OWNER = "00000000-0000-4000-8000-0000000000a1";
const REVIEWER = "00000000-0000-4000-8000-0000000000a2";

/** Replays recordings by CONTENT (pre-fill never tells the model the slot), and counts calls. */
class ContentAI implements DocumentAIProvider {
  readonly name = "content-recorded";
  readonly model = "recorded";
  calls = 0;
  private images = 0;
  constructor(private readonly recs: Recording[]) {}
  async extract(req: ExtractRequest): Promise<ExtractResponse> {
    this.calls++;
    const text = req.document.text ?? "";
    const key = (r: Recording) => {
      const t = r.reading.detected_type as keyof Recording["reading"];
      const f = r.reading[t] as Record<string, { value: string | null }> | null;
      return f?.cin_or_llpin?.value ?? f?.gstin?.value ?? f?.pan?.value ?? null;
    };
    const byKey = [...this.recs].sort((x, y) => (key(y)?.length ?? 0) - (key(x)?.length ?? 0)); // CIN > GSTIN > PAN (certificates also print the PAN)
    // Images (photos) are matched in the order they were uploaded.
    const hit = text ? byKey.find((r) => r.input === "text layer" && key(r) && text.includes(key(r)!)) : this.recs.filter((r) => r.input === "image")[this.images++];
    if (!hit) throw Object.assign(new Error("no recording for this content"), { status: 400 });
    return { text: JSON.stringify(hit.reading), model: "recorded", latencyMs: 1 };
  }
}
class FailingAI implements DocumentAIProvider {
  readonly name = "must-not-be-called";
  readonly model = "none";
  async extract(): Promise<ExtractResponse> {
    throw Object.assign(new Error("The pipeline should have reused the upload reading"), { status: 400 });
  }
}

let mem: MemoryDb;
let db: Db;
beforeAll(() => {
  process.env.BANK_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  delete process.env.RESEND_API_KEY;
});
beforeEach(async () => {
  mem = new MemoryDb();
  db = mem as unknown as Db;
  mem.rows("profiles").push(
    { id: OWNER, role: "vendor", full_name: "Vikram Vendor", email: "vikram@sharmatraders.example", is_out_of_office: false },
    { id: REVIEWER, role: "reviewer", full_name: "Priya Reviewer", email: "priya@test", is_out_of_office: false },
  );
  await seedReferenceData(mem as unknown as Parameters<typeof seedReferenceData>[0]);
});

/** What the browser does: put the file in <owner>/<submission>/<slot>-<rand>-<name>. */
async function browserUpload(submissionId: string, slot: DocumentSlot, fixturePath: string, rand = "abc123") {
  const bytes = new Uint8Array(fs.readFileSync(path.join(FX, fixturePath)));
  const p = `${OWNER}/${submissionId}/${slot}-${rand}-${path.basename(fixturePath)}`;
  await mem.storage.from("vendor-documents").upload(p, bytes, { contentType: "application/octet-stream" });
  return p;
}

function f1Values(): WizardValues {
  const f = getFixture("F1").form;
  return {
    legal_name: f.legal_name, trade_name: f.trade_name, entity_type: f.entity_type, cin_or_llpin: f.cin_or_llpin,
    address_line: f.address_line, city: f.city, state: f.state, pincode: f.pincode,
    contact_name: f.contact_name, contact_email: f.contact_email, contact_phone: f.contact_phone,
    expected_annual_spend_inr: f.expected_annual_spend_inr ? String(f.expected_annual_spend_inr) : "", category: f.category,
    gstin: f.gstin, pan: f.pan, "bank.holder_name": f.bank.holder_name, "bank.ifsc": f.bank.ifsc,
  };
}

describe("smart upload pre-fill (recorded real Gemini readings)", () => {
  it("GST certificate fills GSTIN, PAN (from the GSTIN), name, business type and the address parts", () => {
    const r = suggestionsFromReading(rec("F1/gst_certificate.pdf").reading, "gst_certificate");
    const got = Object.fromEntries(r.suggestions.map((s) => [s.key, s.value]));
    expect(got).toEqual({
      gstin: "07AAKCS4821M1ZY",
      pan: "AAKCS4821M",
      legal_name: "SHARMA TRADERS PRIVATE LIMITED",
      trade_name: "SHARMA TRADERS",
      entity_type: "private_limited",
      address_line: "14, Block A, Connaught Place",
      city: "New Delhi",
      state: "Delhi",
      pincode: "110001",
    });
    expect(r.wrongSlot).toBeNull();
  });

  it("cheque fills IFSC and holder, but never the account number (typed twice) — only its last 4 for comparison", () => {
    const r = suggestionsFromReading(rec("F1/cancelled_cheque.jpg").reading, "cancelled_cheque");
    expect(r.suggestions.map((s) => s.key).sort()).toEqual(["bank.holder_name", "bank.ifsc"]);
    expect(r.chequeAccountLast4).toBe("4821");
    expect(r.chequeBank).toBe("HDFC Bank");
  });

  it("a cheque in the GST slot is flagged at once and fills nothing (E9)", () => {
    const r = suggestionsFromReading(rec("F1/cancelled_cheque.jpg").reading, "gst_certificate");
    expect(r.wrongSlot).toBe("This looks like a cancelled cheque, not a GST certificate. Please upload your GST certificate here.");
    expect(r.suggestions).toEqual([]);
  });

  it("never overwrites what the vendor typed; a replaced upload updates what it filled", () => {
    const s = [{ key: "legal_name" as const, value: "SHARMA TRADERS PRIVATE LIMITED", confidence: 1 }, { key: "city" as const, value: "New Delhi", confidence: 1 }];
    expect(applicableSuggestions(s, "gst_certificate", { legal_name: "Sharma Traders Pvt Ltd" }, {}).map((x) => x.key)).toEqual(["city"]);
    expect(applicableSuggestions(s, "gst_certificate", { legal_name: "OLD NAME" }, { legal_name: "gst_certificate" }).map((x) => x.key)).toEqual(["legal_name", "city"]);
    expect(applicableSuggestions(s, "pan_card", { legal_name: "OLD NAME" }, { legal_name: "gst_certificate" }).map((x) => x.key)).toEqual(["city"]);
  });

  it("parses Indian addresses and constitutions", () => {
    expect(splitIndianAddress("No. 42, 3rd Cross, Residency Road, Bengaluru, Karnataka - 560001")).toEqual({ address_line: "No. 42, 3rd Cross, Residency Road", city: "Bengaluru", state: "Karnataka", pincode: "560001" });
    expect(splitIndianAddress("22, Ashok Marg, Hazratganj, Lucknow, Uttar Pradesh - 226001").city).toBe("Lucknow");
    expect(entityFromConstitution("Limited Liability Partnership")).toBe("llp");
    expect(entityFromConstitution("Proprietorship")).toBe("proprietorship");
    expect(entityFromConstitution("Public Limited Company")).toBe("public_limited");
  });
});

describe("form validation (Section 16 wording)", () => {
  const r = rules as unknown as Parameters<typeof fieldIssue>[2];
  it("a GSTIN checksum failure is called a typo, not 'invalid'", () => {
    expect(fieldIssue("gstin", { gstin: "07AAKCS4821M1ZX" }, r).error).toBe("This looks like a typo — please check each character.");
  });
  it("PAN ≠ PAN inside GSTIN and GSTIN state ≠ address state are warnings, never blocks (E1, E6 must be submittable)", () => {
    expect(fieldIssue("pan", { pan: "AAKCR5205L", gstin: "07AAKCR5502L1Z5" }, r)).toEqual({ warning: expect.stringContaining("AAKCR5502L") });
    expect(fieldIssue("gstin", { gstin: "07AAKCS4821M1ZY", state: "Maharashtra" }, r)).toEqual({ warning: expect.stringContaining("Delhi") });
  });
  it("account number must be typed twice", () => {
    expect(fieldIssue("bank.account_number", {}, r, { number: "50100123454821", confirm: "", savedLast4: null }).error).toBe("Type the account number again to confirm it.");
    expect(fieldIssue("bank.account_number", {}, r, { number: "", confirm: "", savedLast4: "4821" })).toEqual({ hint: "Saved: account ending 4821." });
  });
  it("normalises state names and IDs for storage", () => {
    const f = toSubmissionForm({ state: "new delhi", gstin: "07-AAKCS4821M-1ZY", "bank.ifsc": "hdfc0000123" });
    expect([f.state, f.gstin, f.bank.ifsc]).toEqual(["Delhi", "07AAKCS4821M1ZY", "HDFC0000123"]);
  });
});

describe("browser blur check matches the pipeline's", () => {
  it("scores the clean and blurry cheque photos on the same side of the threshold as the server", async () => {
    for (const [file, blurry] of [["F1/cancelled_cheque.jpg", false], ["F5/cancelled_cheque_blurry.jpg", true]] as const) {
      const bytes = fs.readFileSync(path.join(FX, file));
      const { data, info } = await sharp(bytes).rotate().greyscale().resize({ width: ANALYSIS_WIDTH }).raw().toBuffer({ resolveWithObject: true });
      const client = laplacianVariance(new Uint8Array(data.buffer, data.byteOffset, info.width * info.height), info.width, info.height);
      const server = (await inspectImage(new Uint8Array(bytes))).blurScore;
      expect(client < rules.quality.blur_min).toBe(blurry);
      expect(server < rules.quality.blur_min).toBe(blurry);
      expect(Math.abs(client - server) / Math.max(server, 1)).toBeLessThan(0.15);
    }
  });
});

describe("draft → submit → pipeline (F1 through the wizard)", () => {
  it("autosaves, pre-fills from uploads, submits once, and the pipeline reuses the upload readings", async () => {
    const draft = await ensureDraft(db, OWNER);
    expect((await ensureDraft(db, OWNER)).submissionId).toBe(draft.submissionId); // resume, not a second draft

    // Account typed twice → saved encrypted; form_data keeps the last 4 only.
    const saved = await saveDraft(db, OWNER, { values: f1Values(), prefilledFrom: { legal_name: "gst_certificate" }, account: { number: "50100123454821", confirm: "50100123454821" } });
    expect(saved.accountLast4).toBe("4821");
    const sub = mem.rows("submissions")[0];
    expect(JSON.stringify(sub.form_data)).not.toContain("50100123454821");
    expect((mem.rows("bank_accounts")[0] as { account_number_encrypted: string }).account_number_encrypted).not.toContain("50100123454821");
    await expect(saveDraft(db, OWNER, { values: {}, account: { number: "50100123454821", confirm: "50100123454822" } })).rejects.toThrow(DraftError);

    const ai = new ContentAI(["gst_certificate.pdf", "pan_card.pdf", "cancelled_cheque.jpg", "incorporation_certificate.pdf"].map((f) => rec(`F1/${f}`)));
    for (const doc of getFixture("F1").documents) {
      const p = await browserUpload(draft.submissionId, doc.slot as DocumentSlot, doc.path);
      const d = await attachDocument(db, OWNER, rules, { slot: doc.slot as DocumentSlot, path: p });
      expect(d.quality.ok).toBe(true);
      const read = await readDocumentForPrefill(db, ai, OWNER, rules, d.id);
      expect(read.prefill?.wrongSlot).toBeNull();
      if (doc.slot === "gst_certificate") expect(read.prefill?.suggestions.find((s) => s.key === "gstin")?.value).toBe("07AAKCS4821M1ZY");
    }
    expect(ai.calls).toBe(4);
    // Reading again is free: cached on the document against its sha256.
    await readDocumentForPrefill(db, ai, OWNER, rules, mem.rows("documents")[0].id as string);
    expect(ai.calls).toBe(4);

    const s1 = await submitDraft(db, OWNER, rules, { idempotencyKey: "wizard-key-1" });
    const s2 = await submitDraft(db, OWNER, rules, { idempotencyKey: "wizard-key-1" }); // double click
    expect(s2).toEqual({ runId: s1.runId, existing: true });
    expect(mem.rows("runs")).toHaveLength(1);
    expect((await applicationState(db, OWNER)).kind).toBe("locked");

    await runPipeline(db, s1.runId, { ai: new FailingAI(), ifscLookup: offlineIfscLookup });
    const decision = mem.rows("run_stages").find((s) => s.key === "decision")!;
    expect((decision.output as { recommendation: string }).recommendation).toBe("approve");
    const classify = mem.rows("run_stages").find((s) => s.key === "classify")!;
    expect(JSON.stringify(classify.output)).toContain("reused for the same file");

    // Email copy recorded next to the portal copy (no key in tests → not sent, never a failure).
    const msgs = mem.rows("messages").filter((m) => m.run_id === s1.runId);
    expect(msgs.map((m) => m.channel).sort()).toEqual(["email", "portal"]);
    expect(msgs.find((m) => m.channel === "email")!.delivery_status).toBe("skipped: RESEND_API_KEY not set");
  }, 60_000);

  it("refuses to submit with missing details, listing them in wizard order", async () => {
    await ensureDraft(db, OWNER);
    await saveDraft(db, OWNER, { values: { legal_name: "Sharma Traders Private Limited", entity_type: "private_limited" } });
    const err = await submitDraft(db, OWNER, rules, { idempotencyKey: "k" }).catch((e) => e);
    expect(err).toBeInstanceOf(DraftError);
    const keys = (err as DraftError).issues.map((i) => i.key);
    expect(keys.slice(0, 2)).toEqual(["cin_or_llpin", "address_line"]);
    expect(keys).toContain("bank.account_number");
    expect(keys).toContain("doc:gst_certificate");
  });

  it("rejects password-protected PDFs and files outside the vendor's own folder", async () => {
    const draft = await ensureDraft(db, OWNER);
    const enc = new TextEncoder().encode("%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj\ntrailer << /Encrypt 2 0 R >>\n%%EOF");
    const p = `${OWNER}/${draft.submissionId}/gst_certificate-abc123-locked.pdf`;
    await mem.storage.from("vendor-documents").upload(p, enc, {});
    await expect(attachDocument(db, OWNER, rules, { slot: "gst_certificate", path: p })).rejects.toThrow("This PDF is password-protected. Please upload an unlocked copy.");
    await expect(attachDocument(db, OWNER, rules, { slot: "gst_certificate", path: `someone-else/${draft.submissionId}/x.pdf` })).rejects.toThrow("can't be used");
  });
});

describe("New application (Dev Mode, demo supplier)", () => {
  it("starts a fresh draft next to a submitted application and never deletes anything", async () => {
    await ensureDraft(db, OWNER);
    mem.rows("vendors")[0].status = "approved";
    mem.rows("submissions")[0].submitted_at = new Date().toISOString();
    // Without the Dev Mode opt-in, a submitted application stays the only one.
    await expect(ensureDraft(db, OWNER)).rejects.toThrow(DraftError);
    const fresh = await ensureDraft(db, OWNER, { allowNew: true });
    expect(mem.rows("vendors")).toHaveLength(2);
    expect(mem.rows("vendors").some((v) => v.status === "approved")).toBe(true);
    expect((await applicationState(db, OWNER)).kind).toBe("draft");
    expect((await ensureDraft(db, OWNER, { allowNew: true })).vendorId).toBe(fresh.vendorId); // resumes it
  });

  it("also starts one beside an application waiting for fixes, which stays fixable", async () => {
    await ensureDraft(db, OWNER);
    mem.rows("vendors")[0].status = "pending";
    await expect(ensureDraft(db, OWNER)).rejects.toThrow(DraftError); // not without the Dev Mode opt-in
    await ensureDraft(db, OWNER, { allowNew: true });
    expect(mem.rows("vendors").map((v) => v.status).sort()).toEqual(["draft", "pending"]);
  });
});

describe("E9 from the browser: a cheque uploaded in the GST-certificate slot", () => {
  it("is flagged at upload, can still be submitted, and comes back as a fix item", async () => {
    const fx = getFixture("F13");
    const draft = await ensureDraft(db, OWNER);
    const v = fx.form;
    await saveDraft(db, OWNER, {
      values: { ...f1Values(), legal_name: v.legal_name, trade_name: v.trade_name, gstin: v.gstin, pan: v.pan, cin_or_llpin: v.cin_or_llpin, address_line: v.address_line, city: v.city, state: v.state, pincode: v.pincode, contact_name: v.contact_name, contact_email: v.contact_email, contact_phone: v.contact_phone, "bank.holder_name": v.bank.holder_name, "bank.ifsc": v.bank.ifsc },
      account: { number: v.bank.account_number, confirm: v.bank.account_number },
    });
    const ai = new ContentAI(fx.documents.map((d) => rec(d.path)));
    const warnings: (string | null)[] = [];
    for (const doc of fx.documents) {
      const d = await attachDocument(db, OWNER, rules, { slot: doc.slot as DocumentSlot, path: await browserUpload(draft.submissionId, doc.slot as DocumentSlot, doc.path) });
      warnings.push((await readDocumentForPrefill(db, ai, OWNER, rules, d.id)).prefill?.wrongSlot ?? null);
    }
    expect(warnings[0]).toBe("This looks like a cancelled cheque, not a GST certificate. Please upload your GST certificate here.");
    expect(warnings.slice(1)).toEqual([null, null, null]);
    const { runId } = await submitDraft(db, OWNER, rules, { idempotencyKey: "e9" });
    await runPipeline(db, runId, { ai: new FailingAI(), ifscLookup: offlineIfscLookup }); // every reading reused
    expect(mem.rows("vendors")[0].status).toBe("pending");
    const view = (await getFixView(db, OWNER))!;
    expect(view.items.map((i) => [i.id, i.message])).toEqual([["doc:gst_certificate", "The file in 'GST certificate' looks like a cancelled cheque. Please upload your GST certificate."]]);
  }, 60_000);
});

describe("one draft per account", () => {
  it("two requests opening the form at the same time end up with the same single draft", async () => {
    const [a, b] = await Promise.all([ensureDraft(db, OWNER), ensureDraft(db, OWNER)]);
    expect(a.submissionId).toBe(b.submissionId);
    expect(mem.rows("vendors")).toHaveLength(1);
    expect((await applicationState(db, OWNER)).kind).toBe("draft");
  });
});

describe("What to fix → targeted resubmission (E5 through the portal)", () => {
  it("lists only vendor-facing wording, allows only the listed items, and re-runs the pipeline", async () => {
    const fx = getFixture("F5");
    const draft = await ensureDraft(db, OWNER);
    const v = fx.form;
    await saveDraft(db, OWNER, {
      values: { ...f1Values(), legal_name: v.legal_name, trade_name: v.trade_name, gstin: v.gstin, pan: v.pan, cin_or_llpin: v.cin_or_llpin, address_line: v.address_line, city: v.city, state: v.state, pincode: v.pincode, contact_name: v.contact_name, contact_email: v.contact_email, contact_phone: v.contact_phone, "bank.holder_name": v.bank.holder_name, "bank.ifsc": v.bank.ifsc },
      account: { number: v.bank.account_number, confirm: v.bank.account_number },
    });
    for (const doc of fx.documents) await attachDocument(db, OWNER, rules, { slot: doc.slot as DocumentSlot, path: await browserUpload(draft.submissionId, doc.slot as DocumentSlot, doc.path) });
    // The incorporation certificate is missing: submitting needs the vendor's explicit "send it later".
    const refused = await submitDraft(db, OWNER, rules, { idempotencyKey: "f5" }).catch((e) => e);
    expect((refused as DraftError).issues.map((i) => i.key)).toEqual(["doc:incorporation_certificate"]);
    const { runId } = await submitDraft(db, OWNER, rules, { idempotencyKey: "f5", acceptMissingDocuments: true });
    const ai = new ContentAI(["gst_certificate.pdf", "pan_card.pdf"].map((f) => rec(`F5/${f}`)));
    await runPipeline(db, runId, { ai, ifscLookup: offlineIfscLookup });
    expect(mem.rows("vendors")[0].status).toBe("pending");

    const view = (await getFixView(db, OWNER))!;
    expect(view.items.map((i) => i.id)).toEqual(["doc:cancelled_cheque", "doc:incorporation_certificate"]);
    const internal = mem.rows("findings").map((f) => String(f.internal_message));
    for (const item of view.items) expect(internal).not.toContain(item.message);
    expect(view.allowedFields).toEqual([]);

    // A field that isn't on the list stays locked.
    await expect(submitFixes(db, OWNER, rules, { values: { legal_name: "Someone Else Pvt Ltd" }, staged: [], idempotencyKey: "x" })).rejects.toThrow(/Not on the list|Nothing was changed/);

    const staged = [];
    for (const doc of fx.resubmit!.documents) {
      const p = await browserUpload(view.submissionId, doc.slot as DocumentSlot, doc.path, "def456");
      staged.push(await stageFixUpload(db, OWNER, rules, { slot: doc.slot as DocumentSlot, path: p }));
    }
    expect(staged.every((s) => s.quality.ok)).toBe(true);
    await expect(stageFixUpload(db, OWNER, rules, { slot: "pan_card", path: `${OWNER}/${view.submissionId}/pan_card-zzz999-x.pdf` })).rejects.toThrow("isn't on your fix list");

    const res = await submitFixes(db, OWNER, rules, { values: {}, staged: staged.map((s) => ({ slot: s.slot, path: s.path })), idempotencyKey: "fix-1" });
    expect(res.version).toBe(2);
    await runPipeline(db, res.runId, { ai: new ContentAI(["gst_certificate.pdf", "pan_card.pdf"].map((f) => rec(`F5/${f}`)).concat(fx.resubmit!.documents.map((f) => rec(f.path)))), ifscLookup: offlineIfscLookup });
    const last = mem.rows("findings").filter((f) => f.run_id === res.runId && ["fixable", "blocker"].includes(String(f.severity)));
    expect(last.map((f) => `${f.check_code}: ${f.internal_message}`)).toEqual([]);
    expect(mem.rows("vendors")[0].status).toBe("needs_review");
  }, 60_000);
});

describe("email delivery", () => {
  it("never sends to reserved test domains and records why", async () => {
    expect(isReservedAddress("vendor@vendorgate.test")).toBe(true);
    expect(isReservedAddress("a@example.com")).toBe(true);
    expect(isReservedAddress("a@gangafoods.in")).toBe(false);
    process.env.RESEND_API_KEY = "re_test";
    try {
      expect(await sendEmail({ to: "vendor@vendorgate.test", subject: "s", text: "t", html: "h" })).toEqual({ status: "skipped", detail: "test address (vendorgate.test)" });
      let calls = 0;
      const flaky = (async () => {
        calls++;
        return calls < 2 ? new Response("busy", { status: 503 }) : new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
      }) as typeof fetch;
      expect(await sendEmail({ to: "a@gangafoods.in", subject: "s", text: "t", html: "h" }, { fetchImpl: flaky, baseDelayMs: 1 })).toEqual({ status: "sent", detail: "resend em_1" });
      const refused = (async () => new Response('{"message":"domain not verified"}', { status: 403 })) as typeof fetch;
      const r = await sendEmail({ to: "a@gangafoods.in", subject: "s", text: "t", html: "h" }, { fetchImpl: refused, baseDelayMs: 1 });
      expect(r.status).toBe("failed");
      expect(r.detail).toContain("403");
    } finally {
      delete process.env.RESEND_API_KEY;
    }
  });

  it("puts a Fix link next to each item, escaping the text", () => {
    const { text, html } = renderVendorEmail({
      subject: "Action needed",
      body: "Hi <b>X</b>, please fix:\n\n1. Upload a clear photo\n\nOpen your application.",
      items: [{ check_code: "ILLEGIBLE_DOCUMENT", field: null, slot: "cancelled_cheque", message: "Upload a clear photo" }],
    });
    expect(text).toContain("/vendor/fix?open=doc%3Acancelled_cheque");
    expect(html).toContain("Hi &lt;b&gt;X&lt;/b&gt;");
    expect(html).not.toContain("<b>X</b>");
  });
});
