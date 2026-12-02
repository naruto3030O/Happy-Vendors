/**
 * Phase 7.5: requesters + vendor invites, the new Section 12 priority score, MSME (Udyam), staff
 * onboarding and deactivation, separation of duties. In-memory database, recorded AI, no network.
 */
import { randomBytes } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CHECKLIST, DEFAULT_RULES } from "@/lib/config/defaults";
import { acceptVendorInvite, cancelVendorInvite, createVendorInvite, InviteError, lookupInvite, requesterStats, resendVendorInvite, startInvitedApplication, reviewInviteSpend } from "@/lib/invites/service";
import { assessMsme } from "@/lib/pipeline/msme";
import { daysUntil, scorePriority, type PriorityInput } from "@/lib/pipeline/priority";
import type { Db, Rules } from "@/lib/pipeline/types";
import { decideCase } from "@/lib/review/case";
import { loadQueue } from "@/lib/review/queue";
import { acceptStaffInvite, deactivateStaff, inviteStaff, lookupToken, OnboardingError, passwordProblems, requestPasswordReset, resetPassword, type AuthAdmin } from "@/lib/staff/onboarding";
import { MemoryDb } from "@/lib/testing/memory-db";
import { applicationState } from "@/lib/vendor/draft";
import { validateUdyam } from "@/lib/validators";
import { getFixture } from "../../../fixtures/definitions";
import { offlineIfscLookup, runFixture } from "../../../fixtures/runner";
import { seedReferenceData } from "../../../fixtures/seed-reference";

const OWNER = "00000000-0000-4000-8000-0000000000c1";
const OWNER2 = "00000000-0000-4000-8000-0000000000c5";
const REVIEWER = "00000000-0000-4000-8000-0000000000c2";
const ADMIN = "00000000-0000-4000-8000-0000000000c3";
const REQUESTER = "00000000-0000-4000-8000-0000000000c4";
const rules = DEFAULT_RULES as unknown as Rules;
const NOW = new Date("2026-11-29T06:30:00Z"); // 12:00 IST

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
    { id: OWNER, role: "vendor", full_name: "Vikram Vendor", email: "vendor@test", status: "active", is_out_of_office: false },
    { id: OWNER2, role: "vendor", full_name: "Lakshmi", email: "orders@kaverispices.example", status: "active", is_out_of_office: false },
    { id: REVIEWER, role: "reviewer", full_name: "Priya Reviewer", email: "priya@happyvendors.example", status: "active", is_out_of_office: false },
    { id: ADMIN, role: "admin", full_name: "Asha Admin", email: "asha@happyvendors.example", status: "active", is_out_of_office: false },
    { id: REQUESTER, role: "requester", full_name: "Rohan Requester", email: "rohan@happyvendors.example", status: "active", is_out_of_office: false },
  );
  mem.rows("checklist_config").push({ id: "c1", version: 1, items: DEFAULT_CHECKLIST, is_active: true });
  await seedReferenceData(mem as unknown as Parameters<typeof seedReferenceData>[0]);
});
const rows = (t: string) => mem.rows(t) as Record<string, unknown>[];
const run = (id: string, extra: Partial<{ ownerId: string; requesterId: string }> = {}) =>
  runFixture(getFixture(id), { db, ownerId: extra.ownerId ?? OWNER, reviewerId: REVIEWER, ai: "recorded", ifscLookup: offlineIfscLookup, requesterId: extra.requesterId ?? REQUESTER });

// ───────────────────────────────────────────────────────────── priority

describe("Section 12 priority (Phase 7.5 weights)", () => {
  const base: PriorityInput = {
    impersonation: false,
    invite: null,
    category: "Office supplies",
    criticalCategories: DEFAULT_RULES.critical_categories,
    approvedInCategory: 1,
    partner: null,
    msme: null,
    submittedAt: NOW,
    now: NOW,
    weights: DEFAULT_RULES.priority_weights,
  };
  const pts = (r: ReturnType<typeof scorePriority>, signal: string) => r.reasons.find((x) => x.signal === signal)?.points;

  it("self-signup earns no business-need points, whatever the vendor typed", () => {
    const r = scorePriority(base);
    expect(r.score).toBe(0);
    expect(pts(r, "Business need")).toBe(0);
  });
  it("need-by bands (invited only): ≤ 3 days 30, ≤ 7 days 20, ≤ 14 days 10, ≤ 30 days 5", () => {
    const at = (d: number) => scorePriority({ ...base, invite: { neededBy: new Date(NOW.getTime() + 5.5 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10), spend: 0, spendStatus: "not_required" } });
    expect([2, 6, 12, 25, 60].map((d) => pts(at(d), "Needed by (invite)"))).toEqual([30, 20, 10, 5, 0]);
    expect(daysUntil("2026-11-29", NOW)).toBe(0);
  });
  it("spend above the threshold earns nothing until an admin confirms it", () => {
    const inv = (spendStatus: "unverified" | "confirmed") => ({ neededBy: "2027-06-01", spend: 80_00_000, spendStatus });
    expect(pts(scorePriority({ ...base, invite: inv("unverified") }), "Expected yearly spend")).toBe(0);
    expect(pts(scorePriority({ ...base, invite: inv("confirmed") }), "Expected yearly spend")).toBe(6);
  });
  it("critical category +15, no approved vendor in category +10, partner +20 (Tier 1), micro/small MSME +10, medium 0", () => {
    const r = scorePriority({ ...base, category: "raw materials", approvedInCategory: 0, partner: { legal_name: "Ganga Foods", tier: "tier1" }, msme: { verified: true, class: "small" } });
    expect([pts(r, "Critical category"), pts(r, "No approved vendor in category"), pts(r, "Strategic partner"), pts(r, "MSME (Udyam)")]).toEqual([15, 10, 20, 10]);
    expect(r.tier).toBe("tier1");
    expect(pts(scorePriority({ ...base, msme: { verified: true, class: "medium" } }), "MSME (Udyam)")).toBe(0);
  });
  it("impersonation forces 0; the total is capped at 100", () => {
    expect(scorePriority({ ...base, impersonation: true, partner: { legal_name: "x", tier: "tier1" } }).score).toBe(0);
    const big = scorePriority({ ...base, invite: { neededBy: "2026-11-30", spend: 2e7, spendStatus: "confirmed" }, category: "Logistics", approvedInCategory: 0, partner: { legal_name: "x", tier: "tier1" }, msme: { verified: true, class: "micro" }, submittedAt: new Date(NOW.getTime() - 20 * 3_600_000) });
    expect(big.score).toBe(100);
  });
});

// ───────────────────────────────────────────────────────────── MSME

describe("MSME (Udyam)", () => {
  const cert = (o: Partial<Record<"udyam_number" | "enterprise_name" | "classification" | "major_activity", string>> = {}) => ({
    present: true,
    udyam_number: { value: o.udyam_number ?? "UDYAM-KR-03-0045678", confidence: 1 },
    enterprise_name: { value: o.enterprise_name ?? "KAVERI SPICES PRIVATE LIMITED", confidence: 1 },
    classification: { value: o.classification ?? "MICRO", confidence: 1 },
    major_activity: { value: o.major_activity ?? "MANUFACTURING", confidence: 1 },
  });
  const assess = (o: { typed?: string; claimed?: string; c?: ReturnType<typeof cert> | null }) =>
    assessMsme({ typedNumber: o.typed ?? "UDYAM-KR-03-0045678", claimedClass: o.claimed ?? "micro", legalName: "Kaveri Spices Private Limited", certificate: o.c === undefined ? cert() : o.c, minConfidence: 0.6, nameBands: DEFAULT_RULES.name_match });

  it("format: UDYAM-XX-00-0000000", () => {
    expect(validateUdyam("udyam kr 03 0045678").ok).toBe(true);
    expect(validateUdyam("UDYAM-KR-3-45678").ok).toBe(false);
  });
  it("verified micro → payment terms 15 days", () => {
    expect(assess({})).toMatchObject({ verified: true, class: "micro", activity: "manufacturing", paymentTermsDays: 15, issues: [] });
  });
  it("Udyam name doesn't match the legal name → review", () => {
    const r = assess({ c: cert({ enterprise_name: "RAJ TRADING COMPANY" }) });
    expect(r.verified).toBe(false);
    expect(r.issues.map((i) => i.code)).toEqual(["UDYAM_NAME_MISMATCH"]);
  });
  it("certificate says medium, vendor claimed small → review; medium never gets payment terms", () => {
    const r = assess({ claimed: "small", c: cert({ classification: "MEDIUM" }) });
    expect(r.issues.map((i) => i.code)).toEqual(["MSME_CLASS_MISMATCH"]);
    expect(r.paymentTermsDays).toBeNull();
    expect(assess({ claimed: "medium", c: cert({ classification: "MEDIUM" }) })).toMatchObject({ verified: true, paymentTermsDays: null });
  });
  it("typed number ≠ certificate → fixable; number without a certificate → not verified (info)", () => {
    expect(assess({ typed: "UDYAM-KR-03-0045679" }).issues.map((i) => i.code)).toEqual(["UDYAM_FORM_VS_CERT"]);
    expect(assess({ c: null }).issues.map((i) => i.code)).toEqual(["MSME_NOT_VERIFIED"]);
    expect(assessMsme({ legalName: "x", certificate: null, minConfidence: 0.6, nameBands: DEFAULT_RULES.name_match }).applies).toBe(false);
  });
  it("F17 through the pipeline: verified micro stored on the vendor for the ERP push", async () => {
    await run("F17");
    const v = rows("vendors")[0];
    expect([v.msme_verified, v.msme_class, v.msme_activity, v.payment_terms_days]).toEqual([true, "micro", "manufacturing", 15]);
  }, 60_000);
});

// ───────────────────────────────────────────────────────────── queue + separation of duties

describe("fast lane", () => {
  it("an invited, urgent, verified micro-MSME jumps above an older self-signup — same checks for both", async () => {
    const old = await run("F1");
    // F1 has been waiting 6 hours.
    const r1 = rows("runs").find((r) => r.id === old.steps[0].runId)!;
    r1.entered_review_at = new Date(Date.now() - 6 * 3_600_000).toISOString();
    r1.due_at = new Date(Date.now() + 42 * 3_600_000).toISOString();
    const fast = await run("F17", { ownerId: OWNER2 });
    const q = await loadQueue(db, REVIEWER, {});
    expect(q.map((c) => c.legalName)).toEqual(["Kaveri Spices Private Limited", "Sharma Traders Private Limited"]);
    expect(q[0].priorityReasons.map((r) => r.signal)).toEqual(expect.arrayContaining(["Needed by (invite)", "Critical category", "MSME (Udyam)", "Expected yearly spend"]));
    expect(q[1].effectivePriority).toBeGreaterThan(0); // aging still counts for the self-signup
    // Same 14 stages for both.
    const stages = (runId: string) => rows("run_stages").filter((s) => s.run_id === runId).map((s) => s.key);
    expect(stages(fast.steps[0].runId)).toEqual(stages(old.steps[0].runId));
  }, 60_000);

  it("whoever invited a vendor is never assigned it and can't decide it", async () => {
    const out = await run("F17", { requesterId: REVIEWER }); // the reviewer raised the invite
    const runId = out.steps[0].runId;
    expect(rows("runs").find((r) => r.id === runId)!.assigned_to).toBe(ADMIN);
    await expect(decideCase(db, { runId, actor: { id: REVIEWER, role: "reviewer", email: "priya@x" }, decision: "approved", reason: "" }, { stepUp: false, verifyPassword: async () => true })).rejects.toThrow(/You invited this vendor/);
  }, 60_000);
});

// ───────────────────────────────────────────────────────────── invites

describe("vendor invites", () => {
  const requester = { id: REQUESTER, role: "requester", name: "Rohan Requester" };
  const input = { company_name: "Kaveri Spices Private Limited", contact_email: "Orders@KaveriSpices.example", needed_by: "2026-12-30", category: "Raw materials", expected_annual_spend_inr: 3_000_000, reason: "Our only turmeric supplier closed." };

  it("urgent need-by needs a justification; big spend is unverified; everything is audited", async () => {
    await expect(createVendorInvite(db, requester, rules, { ...input, needed_by: "2026-11-30" }, NOW)).rejects.toThrow(InviteError);
    const urgent = await createVendorInvite(db, requester, rules, { ...input, needed_by: "2026-11-30", urgent_justification: "Production stops on Friday without turmeric." }, NOW);
    expect(urgent.urgent).toBe(true);
    const big = await createVendorInvite(db, requester, rules, { ...input, expected_annual_spend_inr: 80_00_000 }, NOW);
    expect(big.spendStatus).toBe("unverified");
    expect(rows("vendor_invites")[0].contact_email).toBe("orders@kaverispices.example");
    expect(rows("audit_log").filter((a) => a.action === "invite.created")).toHaveLength(2);
    await expect(reviewInviteSpend(db, { id: REQUESTER, role: "requester" }, big.id, true, rules, NOW)).rejects.toThrow(/Only an admin/);
    await reviewInviteSpend(db, { id: ADMIN, role: "admin" }, big.id, true, rules, NOW);
    expect(rows("vendor_invites").find((i) => i.id === big.id)!.spend_status).toBe("confirmed");
  });

  it("the vendor accepts once; the application inherits company, contact, category and spend", async () => {
    const inv = await createVendorInvite(db, requester, rules, input, NOW);
    const token = inv.link.split("/invite/")[1];
    expect((await lookupInvite(db, token, NOW))?.status).toBe("valid");
    await acceptVendorInvite(db, OWNER2, token, NOW);
    await expect(startInvitedApplication(db, OWNER2, token)).resolves.toBeUndefined();
    await expect(startInvitedApplication(db, OWNER, token)).rejects.toThrow(/already been used/);
    expect(rows("audit_log").filter((entry) => entry.action === "invite.accepted")).toHaveLength(1);
    const s = await applicationState(db, OWNER2);
    expect(s.kind).toBe("draft");
    if (s.kind === "draft") {
      expect([s.draft.values.legal_name, s.draft.values.contact_email, s.draft.values.category, s.draft.values.expected_annual_spend_inr]).toEqual(["Kaveri Spices Private Limited", "orders@kaverispices.example", "Raw materials", "3000000"]);
      expect(s.draft.invite?.requester).toBe("Rohan Requester");
    }
    expect(rows("vendors")[0].invite_id).toBe(inv.id);
    await expect(acceptVendorInvite(db, OWNER, token, NOW)).rejects.toThrow(/already been used/);
  });

  it("blocks spend confirmation for a cancelled invite", async () => {
    const invite = await createVendorInvite(db, requester, rules, { ...input, expected_annual_spend_inr: 8_000_000 }, NOW);
    await cancelVendorInvite(db, requester, invite.id);
    await expect(reviewInviteSpend(db, { id: ADMIN, role: "admin" }, invite.id, true, rules, NOW))
      .rejects.toThrow(/cancelled invite/);
    expect(rows("vendor_invites")[0].spend_status).toBe("unverified");
  });

  it("keeps a second invite from attaching to an existing invited draft", async () => {
    const first = await createVendorInvite(db, requester, rules, input, NOW);
    const second = await createVendorInvite(db, requester, rules, { ...input, company_name: "Another supplier" }, NOW);
    await acceptVendorInvite(db, OWNER2, first.link.split("/invite/")[1], NOW);
    const secondToken = second.link.split("/invite/")[1];
    await expect(acceptVendorInvite(db, OWNER2, secondToken, NOW)).rejects.toThrow(/already has a draft/);
    expect((await lookupInvite(db, secondToken, NOW))?.status).toBe("valid");
    expect(rows("vendors")[0].invite_id).toBe(first.id);
  });

  it("replaces a vendor invite link even when email is skipped", async () => {
    const invite = await createVendorInvite(db, requester, rules, input, NOW);
    const oldToken = invite.link.split("/invite/")[1];
    const refreshed = await resendVendorInvite(db, requester, invite.id, rules, NOW);
    const freshToken = refreshed.link.split("/invite/")[1];

    expect(refreshed.email.status).toBe("skipped");
    expect(await lookupInvite(db, oldToken, NOW)).toBeNull();
    expect((await lookupInvite(db, freshToken, NOW))?.status).toBe("valid");
  });

  it("dashboard stats per requester", () => {
    expect(
      requesterStats([
        { requested_by: "r", created_at: "2026-11-29T00:00:00Z", needed_by: "2026-12-01", urgent_justification: "x" },
        { requested_by: "r", created_at: "2026-11-29T00:00:00Z", needed_by: "2026-12-09", urgent_justification: null },
      ]),
    ).toEqual([{ requestedBy: "r", sent: 2, urgentPct: 50, avgLeadDays: 5.8 }]);
  });
});

// ───────────────────────────────────────────────────────────── staff onboarding

describe("staff onboarding", () => {
  const calls: string[] = [];
  const auth: AuthAdmin = {
    createUser: async (p) => {
      calls.push(`create ${p.email} ${p.role}`);
      const id = "00000000-0000-4000-8000-0000000000d1";
      mem.rows("profiles").push({ id, email: p.email, role: p.role, status: "active" });
      return { id };
    },
    setPassword: async (id) => void calls.push(`password ${id}`),
    setBanned: async (id, b) => void calls.push(`ban ${id} ${b}`),
    revokeSessions: async (id) => (calls.push(`revoke ${id}`), 2),
    lastSignIns: async () => new Map(),
  };
  const admin = { id: ADMIN, name: "Asha Admin" };

  it("invite → 48 h one-time link → strong password → account; the link can't be reused", async () => {
    calls.length = 0;
    await expect(inviteStaff(db, admin, { email: "neha@gmail.com", role: "reviewer", fullName: "Neha" }, { allowedDomain: "happyvendors.example", now: NOW })).rejects.toThrow(/must be @happyvendors.example/);
    await expect(inviteStaff(db, admin, { email: "priya@happyvendors.example", role: "reviewer", fullName: "" }, { allowedDomain: null, now: NOW })).rejects.toThrow(/already has an account/);
    const { link } = await inviteStaff(db, admin, { email: "Neha@HappyVendors.example", role: "requester", fullName: "Neha" }, { allowedDomain: "happyvendors.example", now: NOW });
    const token = new URL(link).searchParams.get("token")!;
    expect(rows("auth_tokens")[0].token_hash).not.toBe(token); // only the hash is stored
    expect((await lookupToken(db, "staff_invite", token, new Date(NOW.getTime() + 47 * 3_600_000)))?.status).toBe("valid");
    expect((await lookupToken(db, "staff_invite", token, new Date(NOW.getTime() + 49 * 3_600_000)))?.status).toBe("expired");
    await expect(acceptStaffInvite(db, auth, token, { password: "short", fullName: "Neha" }, NOW)).rejects.toThrow(OnboardingError);
    expect(passwordProblems("neha-Strong-Pass-1", "neha@happyvendors.example")).toEqual(["not your email name"]);
    const r = await acceptStaffInvite(db, auth, token, { password: "Tulsi-Garden-2026!", fullName: "Neha" }, NOW);
    expect(r).toEqual({ email: "neha@happyvendors.example", role: "requester" });
    expect(calls).toEqual(["create neha@happyvendors.example requester"]);
    await expect(acceptStaffInvite(db, auth, token, { password: "Tulsi-Garden-2026!", fullName: "Neha" }, NOW)).rejects.toThrow(/already been used/);
  });

  it("forgot password: link for staff only, 1 hour, and a reset signs out other sessions", async () => {
    calls.length = 0;
    expect((await requestPasswordReset(db, "vendor@test", NOW)).link).toBeNull(); // suppliers have no password
    expect((await requestPasswordReset(db, "nobody@x.example", NOW)).link).toBeNull();
    const { link } = await requestPasswordReset(db, "priya@happyvendors.example", NOW);
    await resetPassword(db, auth, new URL(link!).searchParams.get("token")!, "Monsoon-Rain-2026#", NOW);
    expect(calls).toEqual([`password ${REVIEWER}`, `revoke ${REVIEWER}`]);
  });

  it("deactivate: data access ends (status), sign-in blocked, sessions revoked, open cases reassigned, audited", async () => {
    calls.length = 0;
    const out = await run("F1");
    expect(rows("runs").find((r) => r.id === out.steps[0].runId)!.assigned_to).toBe(REVIEWER);
    await expect(deactivateStaff(db, auth, { id: ADMIN }, ADMIN)).rejects.toThrow(/your own account/);
    const r = await deactivateStaff(db, auth, { id: ADMIN }, REVIEWER, NOW);
    expect(r).toEqual({ sessionsEnded: 2, casesMoved: 1 });
    expect(rows("profiles").find((p) => p.id === REVIEWER)!.status).toBe("deactivated");
    expect(calls).toEqual([`ban ${REVIEWER} true`, `revoke ${REVIEWER}`]);
    expect(rows("runs").find((x) => x.id === out.steps[0].runId)!.assigned_to).toBe(ADMIN);
    expect(rows("audit_log").some((a) => a.action === "staff.deactivated")).toBe(true);
  }, 60_000);
});
