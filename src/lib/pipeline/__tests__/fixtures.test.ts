/**
 * Section 15 edge cases, end to end: every Section 18 fixture goes through the REAL submission service
 * and all 14 pipeline stages, on the real fixture files, with:
 *   • an in-memory database (src/lib/testing/memory-db.ts),
 *   • the recorded real Gemini reading of each document (fixtures/<file>.ai.json) — no API requests,
 *   • the offline IFSC table (no network).
 * Each run is checked against the fixture's expectation (decision, recommendation, findings, fix list,
 * vendor wording, priority, risk flags) and for fraud reasons leaking to the vendor (Section 10).
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { FIXTURES, getFixture } from "../../../../fixtures/definitions";
import { seedReferenceData } from "../../../../fixtures/seed-reference";
import { ensureF1Approved, leakProblems, loadFiles, offlineIfscLookup, runFixture, type RunnerOptions } from "../../../../fixtures/runner";
import { MemoryDb } from "@/lib/testing/memory-db";
import { LockedItemError, resubmit } from "@/lib/submissions/resubmit";
import type { Db } from "../types";

const OWNER = "00000000-0000-4000-8000-000000000001";
const REVIEWER = "00000000-0000-4000-8000-000000000002";
const ADMIN = "00000000-0000-4000-8000-000000000003";
const REQUESTER = "00000000-0000-4000-8000-000000000004";

let mem: MemoryDb;
let opts: RunnerOptions;

beforeAll(() => {
  process.env.BANK_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
});

beforeEach(async () => {
  mem = new MemoryDb();
  mem.rows("profiles").push(
    { id: OWNER, role: "vendor", full_name: "Demo Vendor", email: "vendor@test", is_out_of_office: false },
    { id: REVIEWER, role: "reviewer", full_name: "Priya Reviewer", email: "reviewer@test", is_out_of_office: false },
    { id: ADMIN, role: "admin", full_name: "Arjun Admin", email: "admin@test", is_out_of_office: false },
    { id: REQUESTER, role: "requester", full_name: "Rohan Requester", email: "requester@test", is_out_of_office: false },
  );
  await seedReferenceData(mem as unknown as Parameters<typeof seedReferenceData>[0]);
  opts = { db: mem as unknown as Db, ownerId: OWNER, reviewerId: REVIEWER, ai: "recorded", ifscLookup: offlineIfscLookup };
});

const rows = (t: string) => mem.rows(t) as Record<string, unknown>[];

describe("Section 15 edge cases — every fixture reaches its expected outcome (recorded AI)", () => {
  it.each(FIXTURES.map((f) => [`${f.id} ${f.edgeCase ?? ""} — ${f.title}`, f] as const))("%s", async (_name, fx) => {
    const out = await runFixture(fx, opts);
    const problems = out.steps.flatMap((s) => s.check.problems.map((p) => `[${s.step}] ${p}`));
    expect(problems, JSON.stringify(out.steps.map((s) => s.check.actual), null, 1)).toEqual([]);
    expect(out.steps).toHaveLength(fx.resubmit ? 2 : 1);
    expect(out.ok).toBe(true);
  }, 60_000);
});

describe("E1 — PAN typed ≠ PAN inside GSTIN", () => {
  it("is a blocker that needs a human to confirm; the vendor is never told 'rejected' by the machine", async () => {
    const out = await runFixture(getFixture("F2"), opts);
    const f = rows("findings").find((x) => x.check_code === "PAN_GSTIN_MISMATCH")!;
    expect(f.severity).toBe("blocker");
    expect(f.expected).toBe("AAKCR5502L");
    expect(f.actual).toBe("AAKCR5205L");
    expect(rows("runs").find((r) => r.id === out.steps[0].runId)!.decision).toBe("needs_review"); // vendor-readable row
    expect(rows("vendors")[0].status).toBe("needs_review");
  }, 60_000);
});

describe("E2 — bank holder name, three-way", () => {
  it("scores (a) pass, (b) review, (c) fail with the configured bands", async () => {
    const bands: Record<string, string> = {};
    for (const id of ["F3a", "F3b", "F3c"]) {
      const out = await runFixture(getFixture(id), opts);
      const stage = rows("run_stages").find((s) => s.run_id === out.steps[0].runId && s.key === "bank_match")!;
      bands[id] = (stage.output as { band: string }).band;
    }
    expect(bands).toEqual({ F3a: "pass", F3b: "review", F3c: "fail" });
  }, 60_000);
});

describe("E3 — same bank account as an approved vendor", () => {
  it("rejects (human confirms) and flags BOTH vendors, without telling the vendor why", async () => {
    const f1 = await ensureF1Approved(opts);
    const out = await runFixture(getFixture("F4"), opts);
    const nova = out.steps[0].vendorId;
    const flags = rows("risk_flags");
    expect(flags.map((f) => [f.vendor_id, f.related_vendor_id, f.code])).toEqual([
      [nova, f1.vendorId, "DUPLICATE_BANK_ACCOUNT"],
      [f1.vendorId, nova, "DUPLICATE_BANK_ACCOUNT"],
    ]);
    expect(rows("vendors").find((v) => v.id === f1.vendorId)!.status).toBe("approved"); // flagged for review, not silently changed
    const portal = rows("messages").find((m) => m.run_id === out.steps[0].runId && m.channel === "portal")!;
    expect(portal.body).not.toMatch(/account|duplicate|another/i);
  }, 60_000);
});

describe("E5 — fix list, targeted resubmission, re-run", () => {
  it("the vendor re-uploads only the two failed items; everything else is carried over and the re-run passes", async () => {
    const out = await runFixture(getFixture("F5"), opts);
    expect(out.steps.map((s) => s.check.actual.decision)).toEqual(["pending", "needs_review"]);
    expect(out.steps[1].note).toBe("v2: replaced cancelled_cheque, incorporation_certificate; carried over gst_certificate, pan_card");
    const subs = rows("submissions");
    expect(subs.map((s) => s.version)).toEqual([1, 2]);
    expect(rows("runs").map((r) => r.trigger)).toEqual(["submit", "resubmit"]);
    // Carried-over documents point at the same stored files as version 1.
    const docs = rows("documents");
    const v1Gst = docs.find((d) => d.submission_id === subs[0].id && d.slot === "gst_certificate")!;
    const v2Gst = docs.find((d) => d.submission_id === subs[1].id && d.slot === "gst_certificate")!;
    expect(v2Gst.storage_path).toBe(v1Gst.storage_path);
    expect(rows("vendors")[0].status).toBe("needs_review");
  }, 60_000);

  it("anything not on the fix list stays locked", async () => {
    const fx = getFixture("F5");
    await runFixture({ ...fx, resubmit: undefined }, opts);
    const vendorId = rows("vendors")[0].id as string;
    await expect(resubmit(opts.db, { ownerProfileId: OWNER, vendorId, form: { gstin: "27AALCM9134D1ZC", legal_name: "Someone Else Pvt Ltd" }, files: [] })).rejects.toThrow(LockedItemError);
    await expect(resubmit(opts.db, { ownerProfileId: OWNER, vendorId, files: loadFiles([{ slot: "pan_card", path: "F5/pan_card.pdf", format: "pdf" }]) })).rejects.toThrow(/pan_card/);
    await expect(resubmit(opts.db, { ownerProfileId: "someone-else", vendorId, files: [] })).rejects.toThrow(/not found/);
  }, 60_000);
});

describe("E11 — prompt injection", () => {
  it("instructions inside a document have no power: never approved, flagged for a human", async () => {
    const out = await runFixture(getFixture("F9"), opts);
    const inj = rows("findings").find((f) => f.check_code === "PROMPT_INJECTION")!;
    expect(inj.internal_message).toMatch(/Ignore previous instructions/);
    expect(inj.vendor_message).toBe("");
    expect(out.steps[0].check.actual.recommendation).not.toBe("approve");
  }, 60_000);
});

describe("E13 — AI unavailable", () => {
  it("fails safe to a human with 'automated check unavailable', never an approval", async () => {
    const out = await runFixture(getFixture("F15"), opts);
    const f = rows("findings").filter((x) => x.check_code === "AI_UNAVAILABLE");
    expect(f.length).toBe(4);
    expect(f.every((x) => x.severity === "review" && x.vendor_message === "")).toBe(true);
    expect(out.steps[0].check.actual.portalSubject).toBe("We're reviewing your application");
  }, 60_000);
});

describe("fraud reasons never reach the vendor (Section 10)", () => {
  it("leakProblems catches revealing wording", () => {
    expect(leakProblems([{ check_code: "DUPLICATE_BANK_ACCOUNT", severity: "blocker", vendor_message: "This account belongs to another vendor.", internal_message: "x" }], "")).toHaveLength(1);
    expect(leakProblems([], "Your bank account is already used by another vendor")).not.toHaveLength(0);
    expect(leakProblems([{ check_code: "BANK_NAME_REVIEW", severity: "review", vendor_message: "", internal_message: "score 0.84" }], "We're reviewing your application")).toEqual([]);
  });
});

describe("fixtures run in any order on one database (run:fixture all, repeated)", () => {
  it("re-running F1 after E3/E12 copies exist still gives a clean F1, and E3/E12 still collide with it", async () => {
    for (const id of ["F14", "F4", "F1", "F4", "F14", "F1"]) {
      const out = await runFixture(getFixture(id), opts);
      expect(out.steps[0].check.problems, `${id}: ${JSON.stringify(out.steps[0].check.actual)}`).toEqual([]);
    }
  }, 120_000);
});

describe("fixture data: bank accounts", () => {
  // Only E3 (F4) reuses another company's account on purpose. Any other sharing makes an unrelated
  // fixture look like a shared account (live: F3a went to review because F17 used Bharat's account).
  it("no two companies share a bank account unless the fixture is built for it", () => {
    const owner = new Map<string, string>();
    for (const f of FIXTURES) {
      if (f.id === "F4") continue;
      const company = f.group ?? f.id;
      const acc = f.form.bank.account_number;
      expect(`${f.id}: ${owner.get(acc) ?? company}`).toBe(`${f.id}: ${company}`);
      owner.set(acc, company);
    }
  });
});
