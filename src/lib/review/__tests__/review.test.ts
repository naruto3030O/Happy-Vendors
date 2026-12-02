/**
 * Phase 7 reviewer rules and Section 7.1 ownership, on the in-memory database with real fixtures
 * (recorded AI, offline IFSC). Every guard in lib/review/case.ts and the SLA ladder in sla.ts.
 */
import { randomBytes } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CHECKLIST, DEFAULT_RULES } from "@/lib/config/defaults";
import { ChecklistSchema, diffJson, RulesSchema, saveChecklist, saveRules, saveSettings, currentSettings, snapshots } from "@/lib/config/versions";
import type { Db } from "@/lib/pipeline/types";
import { MemoryDb } from "@/lib/testing/memory-db";
import { getFixView } from "@/lib/vendor/fix";
import { getFixture } from "../../../../fixtures/definitions";
import { offlineIfscLookup, runFixture } from "../../../../fixtures/runner";
import { seedReferenceData } from "../../../../fixtures/seed-reference";
import { openCases } from "../assign";
import { CaseError, decideCase, rerunCase, setAvailability, tickChecklist, tickChecklistItems } from "../case";
import { istClock, levelReached, slaElapsed, slaSweep } from "../sla";

const OWNER = "00000000-0000-4000-8000-0000000000b1";
const REVIEWER = "00000000-0000-4000-8000-0000000000b2";
const ADMIN = "00000000-0000-4000-8000-0000000000b3";
const reviewer = { id: REVIEWER, role: "reviewer" as const, email: "priya@test" };
const noStepUp = { stepUp: false, verifyPassword: async () => false };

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
    { id: OWNER, role: "vendor", full_name: "Vikram Vendor", email: "vendor@test", is_out_of_office: false, mute_non_urgent: false },
    { id: REVIEWER, role: "reviewer", full_name: "Priya Reviewer", email: "priya@test", is_out_of_office: false, mute_non_urgent: false },
    { id: ADMIN, role: "admin", full_name: "Asha Admin", email: "asha@test", is_out_of_office: false, mute_non_urgent: false },
  );
  mem.rows("checklist_config").push({ id: "c1", version: 1, items: DEFAULT_CHECKLIST, is_active: true });
  await seedReferenceData(mem as unknown as Parameters<typeof seedReferenceData>[0]);
});

const open = async (id: string) => (await runFixture(getFixture(id), { db, ownerId: OWNER, reviewerId: REVIEWER, ai: "recorded", ifscLookup: offlineIfscLookup })).steps[0].runId;
const tickAll = async (runId: string, actorId = REVIEWER) => {
  for (const i of DEFAULT_CHECKLIST) await tickChecklist(db, { runId, actorId, key: i.key, checked: true });
};
const rows = (t: string) => mem.rows(t) as Record<string, unknown>[];

describe("assignment on entering review", () => {
  it("assigns the least-loaded reviewer and notifies them once (in-app; reserved test addresses are never emailed)", async () => {
    const runId = await open("F1");
    const run = rows("runs").find((r) => r.id === runId)!;
    expect(run.assigned_to).toBe(REVIEWER);
    const n = rows("notifications").filter((x) => x.run_id === runId);
    expect(n.map((x) => [x.recipient_id, x.type])).toEqual([[REVIEWER, "assigned"]]);
    expect(String(n[0].title)).toMatch(/^Action required: Sharma Traders Private Limited needs your review — due by /);
  });
});

describe("decisions", () => {
  it("deciding a case clears its 'Action required' notification; the SLA job clears any left on closed cases", async () => {
    const runId = await open("F1");
    const unread = () => rows("notifications").filter((x) => x.run_id === runId && !x.read_at);
    expect(unread()).toHaveLength(1);
    await tickAll(runId);
    await decideCase(db, { runId, actor: reviewer, decision: "approved", reason: "" }, noStepUp);
    expect(unread()).toHaveLength(0);
    // A notification that was left unread on a case that is no longer open (the bug seen live).
    rows("notifications").push({ id: "stale-1", recipient_id: REVIEWER, run_id: runId, type: "reminder_50", title: "Reminder", read_at: null });
    const r = await slaSweep(db, new Date());
    expect(r.closedNotificationsCleared).toBe(1);
    expect(unread()).toHaveLength(0);
  });

  it("Approve needs every required checklist item; ticks are saved one by one; the vendor is told", async () => {
    const runId = await open("F1");
    await expect(decideCase(db, { runId, actor: reviewer, decision: "approved", reason: "" }, noStepUp)).rejects.toThrow(/Tick every required checklist item/);
    await tickAll(runId);
    expect(Object.keys(rows("review_progress")[0].checklist as object)).toHaveLength(DEFAULT_CHECKLIST.length);
    const res = await decideCase(db, { runId, actor: reviewer, decision: "approved", reason: "" }, noStepUp);
    expect(res).toEqual({ overrodeAi: false, recommendation: "approve" });
    expect(rows("vendors")[0].status).toBe("approved");
    expect(rows("messages").filter((m) => m.channel === "portal").at(-1)!.subject).toBe("You're approved");
    await expect(decideCase(db, { runId, actor: reviewer, decision: "approved", reason: "" }, noStepUp)).rejects.toThrow(/no longer open/);
  });

  it("step-up: a wrong password blocks the decision and is audited", async () => {
    const runId = await open("F1");
    await tickAll(runId);
    const stepUp = { stepUp: true, verifyPassword: async (_e: string, pw: string) => pw === "right" };
    await expect(decideCase(db, { runId, actor: reviewer, decision: "approved", reason: "", password: "wrong" }, stepUp)).rejects.toThrow(/Password incorrect/);
    expect(rows("audit_log").some((a) => a.action === "auth.step_up_failed")).toBe(true);
    await decideCase(db, { runId, actor: reviewer, decision: "approved", reason: "", password: "right" }, stepUp);
    expect(rows("vendors")[0].status).toBe("approved");
  });

  it("E1 blocker: the vendor hears nothing until a human confirms; approving it needs an admin; reject needs a reason", async () => {
    const runId = await open("F2");
    expect(rows("vendors")[0].status).toBe("needs_review");
    expect(rows("messages").filter((m) => m.channel === "portal").map((m) => m.subject)).toEqual(["We're reviewing your application"]);
    await tickAll(runId);
    await expect(decideCase(db, { runId, actor: reviewer, decision: "approved", reason: "looks fine to me" }, noStepUp)).rejects.toThrow(/needs an admin/);
    await expect(decideCase(db, { runId, actor: reviewer, decision: "rejected", reason: "" }, noStepUp)).rejects.toThrow(CaseError);
    await decideCase(db, { runId, actor: reviewer, decision: "rejected", reason: "PAN on the card belongs to another company." }, noStepUp);
    const told = rows("messages").filter((m) => m.channel === "portal").at(-1)!;
    expect(told.body).toMatch(/couldn't verify your details\. Our team will contact you/);
    expect(told.body).not.toMatch(/PAN/);
  });

  it("overriding the AI needs a reason and is recorded as an override", async () => {
    const runId = await open("F1");
    await expect(decideCase(db, { runId, actor: reviewer, decision: "rejected", reason: "no" }, noStepUp)).rejects.toThrow(/differs from the AI/);
    await decideCase(db, { runId, actor: reviewer, decision: "rejected", reason: "Called the vendor: the company is dissolved." }, noStepUp);
    expect(rows("reviews")[0].overrode_ai).toBe(true);
  });

  it("nobody reviews an application they submitted", async () => {
    const runId = await open("F1");
    await expect(tickChecklist(db, { runId, actorId: OWNER, key: "pan_verified", checked: true })).rejects.toThrow(/you submitted/);
  });

  it("Request info puts exactly the picked items on the vendor's fix list, in the reviewer's words", async () => {
    const runId = await open("F3b"); // E2(b): name score in the review band
    await decideCase(
      db,
      { runId, actor: reviewer, decision: "pending", reason: "Holder name is a trading name, need proof.", request: { targets: ["bank.holder_name", "doc:cancelled_cheque"], message: "Please use the account in your company's registered name." } },
      noStepUp,
    );
    expect(rows("vendors")[0].status).toBe("pending");
    const view = (await getFixView(db, OWNER))!;
    expect(view.items.map((i) => [i.id, i.message])).toEqual([
      ["bank.holder_name", "Account holder name: Please use the account in your company's registered name."],
      ["doc:cancelled_cheque", "Cancelled cheque: Please use the account in your company's registered name."],
    ]);
    expect(view.allowedFields).toEqual(["bank.holder_name"]);
    expect(view.allowedSlots).toEqual(["cancelled_cheque"]);
  });

  it("re-run makes a new run on the same submission and reuses the stored AI readings", async () => {
    const runId = await open("F1");
    const { runId: next } = await rerunCase(db, { runId, actorId: REVIEWER });
    expect(rows("runs").find((r) => r.id === next)!.trigger).toBe("manual_rerun");
    expect(rows("documents").every((d) => !!d.ai_reading)).toBe(true);
    expect(rows("vendors")[0].status).toBe("processing");
  });
});

describe("checklist ticks: last action wins on the server (QA 4)", () => {
  it("a save with an older sequence arriving late changes nothing", async () => {
    const runId = await open("F1");
    await tickChecklist(db, { runId, actorId: REVIEWER, key: "pan_verified", checked: false, seq: 200 });
    const after = await tickChecklist(db, { runId, actorId: REVIEWER, key: "pan_verified", checked: true, seq: 100 });
    expect(after.pan_verified.checked).toBe(false);
    const stored = (rows("review_progress")[0].checklist as Record<string, { checked: boolean }>).pan_verified;
    expect(stored.checked).toBe(false);
    // A newer action still applies.
    expect((await tickChecklist(db, { runId, actorId: REVIEWER, key: "pan_verified", checked: true, seq: 300 })).pan_verified.checked).toBe(true);
  }, 60_000);

  it("a batch of six ticks is saved in one write and survives a reload", async () => {
    const runId = await open("F1");
    const keys = DEFAULT_CHECKLIST.slice(0, 6).map((i) => i.key);
    await tickChecklistItems(db, { runId, actorId: REVIEWER, items: keys.map((key, n) => ({ key, checked: true, seq: 1000 + n })) });
    expect(rows("review_progress")).toHaveLength(1);
    const reloaded = rows("review_progress")[0].checklist as Record<string, { checked: boolean }>;
    expect(keys.every((k) => reloaded[k]?.checked)).toBe(true);
  }, 60_000);
});

describe("SLA ladder (E15)", () => {
  const at = (runId: string, fraction: number) => {
    const r = rows("runs").find((x) => x.id === runId)!;
    const s = new Date(r.entered_review_at as string).getTime();
    const e = new Date(r.due_at as string).getTime();
    // 03:00 UTC-ish offsets keep the digest out of the way unless a test asks for it.
    return new Date(s + fraction * (e - s));
  };
  const types = (runId: string) => rows("notifications").filter((n) => n.run_id === runId).map((n) => `${n.type}${n.email_status === "superseded" ? "(superseded)" : ""}→${n.recipient_id === ADMIN ? "admin" : "reviewer"}`);

  it("50 % reminder, 80 % urgent, breach to the admin — each exactly once", async () => {
    const runId = await open("F1");
    await slaSweep(db, at(runId, 0.3), { digest: false });
    expect(types(runId)).toEqual(["assigned→reviewer"]);
    const r1 = await slaSweep(db, at(runId, 0.55), { digest: false });
    const r2 = await slaSweep(db, at(runId, 0.6), { digest: false });
    expect([r1.reminders, r2.reminders, r2.duplicatesSkipped]).toEqual([1, 0, 1]);
    await slaSweep(db, at(runId, 0.85), { digest: false });
    const r4 = await slaSweep(db, at(runId, 1.05), { digest: false });
    expect(r4.breaches).toBe(1);
    expect(types(runId)).toEqual(["assigned→reviewer", "reminder_50→reviewer", "urgent_80→reviewer", "breach_escalation→admin"]);
    expect(rows("audit_log").filter((a) => a.action === "sla.breached")).toHaveLength(1);
  });

  it("a sweep that finds a case already at 85 % sends only 'urgent' and never the stale 50 % reminder", async () => {
    const runId = await open("F1");
    await slaSweep(db, at(runId, 0.85), { digest: false });
    await slaSweep(db, at(runId, 0.9), { digest: false });
    expect(types(runId)).toEqual(["assigned→reviewer", "reminder_50(superseded)→reviewer", "urgent_80→reviewer"]);
  });

  it("out of office: open cases move to someone available right away; new cases skip them", async () => {
    const runId = await open("F1");
    const { moved } = await setAvailability(db, { profileId: REVIEWER, actorId: REVIEWER, outOfOffice: true });
    expect(moved).toBe(1);
    expect((await openCases(db))[0].assignedTo).toBe(ADMIN);
    expect(types(runId)).toContain("reassigned→admin");
  });

  it("daily digest from 09:30 IST, once per reviewer per day", async () => {
    await open("F1");
    const morning = new Date("2026-11-29T04:30:00Z"); // 10:00 IST
    expect(istClock(morning)).toEqual({ date: "2026-11-29", pastDigestTime: true });
    expect(istClock(new Date("2026-11-29T03:30:00Z")).pastDigestTime).toBe(false); // 09:00 IST
    expect((await slaSweep(db, morning)).digests).toBe(1);
    expect((await slaSweep(db, new Date(morning.getTime() + 15 * 60_000))).digests).toBe(0);
    expect(rows("notifications").filter((n) => n.type === "daily_digest")).toHaveLength(1);
  });

  it("maths", () => {
    expect(slaElapsed("2026-11-29T00:00:00Z", "2026-11-29T10:00:00Z", new Date("2026-11-29T05:00:00Z"))).toBe(0.5);
    expect([levelReached(0.49), levelReached(0.5), levelReached(0.8), levelReached(1.2)]).toEqual([null, "reminder_50", "urgent_80", "breach_escalation"]);
  });
});

describe("versioned configuration", () => {
  it("diff lists leaf changes", () => {
    expect(diffJson({ a: { b: 1, c: [1, 2] }, d: "x" }, { a: { b: 2, c: [1, 2] }, d: "x", e: true })).toEqual([
      { path: "a.b", before: 1, after: 2 },
      { path: "e", before: null, after: true },
    ]);
  });
  it("the seeded defaults pass the editors' validation", () => {
    expect(RulesSchema.safeParse(DEFAULT_RULES).success).toBe(true);
    expect(ChecklistSchema.safeParse(DEFAULT_CHECKLIST).success).toBe(true);
    expect(RulesSchema.safeParse({ ...DEFAULT_RULES, name_match: { pass_at_or_above: 0.7, review_at_or_above: 0.8 } }).success).toBe(false);
  });
  it("each save is a new active version; restore = save the old content again; audited", async () => {
    mem.rows("rules_config").push({ id: "r1", version: 1, data: DEFAULT_RULES, is_active: true, created_at: "2026-11-28T00:00:00Z" });
    await saveRules(db, ADMIN, { ...DEFAULT_RULES, name_match: { pass_at_or_above: 0.9, review_at_or_above: 0.75 } });
    expect(rows("rules_config").map((r) => [r.version, r.is_active])).toEqual([[1, false], [2, true]]);
    await saveRules(db, ADMIN, DEFAULT_RULES, "rules.restored");
    expect(rows("rules_config").filter((r) => r.is_active).map((r) => r.version)).toEqual([3]);
    await saveChecklist(db, ADMIN, DEFAULT_CHECKLIST.slice(0, 3));
    expect(rows("checklist_config").filter((r) => r.is_active).map((r) => r.version)).toEqual([2]);
    const s = await currentSettings(db);
    const out = await saveSettings(db, ADMIN, { ...s, session_policy: { ...s.session_policy, idle_timeout_minutes: 15 } });
    expect(out.changes).toEqual([{ path: "session_policy.idle_timeout_minutes", before: 30, after: 15 }]);
    expect((await snapshots(db, "settings")).map((v) => v.version)).toEqual([2, 1]);
    expect(rows("audit_log").map((a) => a.action)).toEqual(expect.arrayContaining(["rules.saved", "rules.restored", "checklist.saved", "settings.saved"]));
  });
});
