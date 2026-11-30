/**
 * QA 1: every fix item opens the right editor. Typed-value findings open the field (with the
 * evidence document as "Or replace the …"); document findings open the upload.
 */
import { randomBytes } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { DOCUMENT_CODES, fixActionLabel, fixRoute } from "@/lib/pipeline/fix-route";
import { composeVendorMessage } from "@/lib/pipeline/stages/outcome";
import type { Db, Finding } from "@/lib/pipeline/types";
import { fixScope } from "@/lib/submissions/resubmit";
import { MemoryDb } from "@/lib/testing/memory-db";
import { getFixture, type Fixture } from "../../../../fixtures/definitions";
import { offlineIfscLookup, runFixture } from "../../../../fixtures/runner";
import { seedReferenceData } from "../../../../fixtures/seed-reference";
import { getFixView } from "../fix";

const OWNER = "00000000-0000-4000-8000-0000000000c1";
const REVIEWER = "00000000-0000-4000-8000-0000000000c2";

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
    { id: OWNER, role: "vendor", full_name: "Vikram Vendor", email: "vendor@test", is_out_of_office: false },
    { id: REVIEWER, role: "reviewer", full_name: "Priya Reviewer", email: "priya@test", is_out_of_office: false },
  );
  await seedReferenceData(mem as unknown as Parameters<typeof seedReferenceData>[0]);
});
const submit = (fx: Fixture) => runFixture(fx, { db, ownerId: OWNER, reviewerId: REVIEWER, ai: "recorded", ifscLookup: offlineIfscLookup });

describe("fix routing for every fixable check", () => {
  const fixable = Object.entries(DEFAULT_RULES.severity as Record<string, string>).filter(([, s]) => s === "fixable").map(([c]) => c);

  it("document checks open the upload; typed-value checks open the field first", () => {
    for (const code of fixable) {
      const r = fixRoute({ check_code: code, field: code === "MISSING_DOCUMENT" ? "cancelled_cheque" : "gstin", slot: "cancelled_cheque" });
      if (DOCUMENT_CODES.has(code)) {
        expect(r.primary, code).toEqual({ kind: "slot", slot: "cancelled_cheque" });
        expect(r.secondary, code).toBeNull();
      } else {
        expect(r.primary, code).toEqual({ kind: "field", key: "gstin" });
        expect(r.secondary, code).toEqual({ kind: "slot", slot: "cancelled_cheque" });
      }
    }
    // A typed-value check without a document opens only the field.
    expect(fixRoute({ check_code: "FORMAT_INVALID", field: "udyam_number" })).toEqual({ primary: { kind: "field", key: "udyam_number" }, secondary: null });
  });

  it("names each item by what to do", () => {
    expect(fixActionLabel("ACCOUNT_VS_CHEQUE", fixRoute({ check_code: "ACCOUNT_VS_CHEQUE", field: "bank.account_number", slot: "cancelled_cheque" }))).toBe("Correct account number");
    expect(fixActionLabel("ILLEGIBLE_DOCUMENT", fixRoute({ check_code: "ILLEGIBLE_DOCUMENT", slot: "cancelled_cheque" }))).toBe("Upload a clear cheque");
    expect(fixActionLabel("DUPLICATE_APPLICATION", fixRoute({ check_code: "DUPLICATE_APPLICATION", field: "gstin" }))).toBe("Get help with an existing GSTIN");
    expect(fixActionLabel("MISSING_DOCUMENT", fixRoute({ check_code: "MISSING_DOCUMENT", field: "incorporation_certificate" }))).toBe("Upload your incorporation certificate");
  });

  it("keeps an account-number problem and a blurry cheque as two separate items", () => {
    const f = (check_code: string, field: string | null, slot: string): Finding =>
      ({ stage_key: "x", check_code, severity: "fixable", field, expected: null, actual: null, evidence: { slot }, internal_message: "", vendor_message: `${check_code} message` }) as Finding;
    const msg = composeVendorMessage([f("ACCOUNT_VS_CHEQUE", "bank.account_number", "cancelled_cheque"), f("ILLEGIBLE_DOCUMENT", null, "cancelled_cheque")], { vendorStatus: "pending", dueAt: null }, "Vikram");
    expect(msg.items.map((i) => i.check_code)).toEqual(["ACCOUNT_VS_CHEQUE", "ILLEGIBLE_DOCUMENT"]);
  });
});

describe("What to fix, end to end", () => {
  it("account number ≠ cheque: Fix opens the account-number editor, replacing the cheque is the second option", async () => {
    const f1 = getFixture("F1");
    const fx: Fixture = { ...f1, form: { ...f1.form, bank: { ...f1.form.bank, account_number: "50100123450001" } } };
    await submit(fx);
    const view = (await getFixView(db, OWNER))!;
    expect(view).not.toBeNull();
    const item = view.items.find((i) => i.checkCode === "ACCOUNT_VS_CHEQUE")!;
    expect(item.label).toBe("Correct account number");
    expect(item.target).toEqual({ kind: "field", key: "bank.account_number" });
    expect(item.secondary).toEqual({ kind: "slot", slot: "cancelled_cheque" });
    expect(item.secondaryLabel).toBe("Or replace the cheque");
    // Both are allowed by the server-side scope; nothing else is.
    const scope = await fixScope(db, view.submissionId);
    expect([...scope.fields]).toEqual(["bank.account_number"]);
    expect([...scope.slots]).toEqual(["cancelled_cheque"]);
  }, 60_000);

  it("E4 typed GSTIN ≠ certificate: the GSTIN field, not an upload", async () => {
    await submit(getFixture("F10"));
    const item = (await getFixView(db, OWNER))!.items.find((i) => i.checkCode === "GSTIN_FORM_VS_CERT")!;
    expect(item.target).toEqual({ kind: "field", key: "gstin" });
    expect(item.label).toBe("Correct GSTIN");
  }, 60_000);

  it("E5 blurry cheque and missing certificate: uploads, labelled by action", async () => {
    await submit({ ...getFixture("F5"), resubmit: undefined });
    const items = (await getFixView(db, OWNER))!.items;
    expect(items.map((i) => [i.label, i.target])).toEqual(
      expect.arrayContaining([
        ["Upload a clear cheque", { kind: "slot", slot: "cancelled_cheque" }],
        ["Upload your incorporation certificate", { kind: "slot", slot: "incorporation_certificate" }],
      ]),
    );
  }, 60_000);
});
