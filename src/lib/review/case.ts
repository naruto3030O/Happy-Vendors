/**
 * The reviewer's decision on a case (Sections 7, 10, 11, 13). Every rule here is enforced on the
 * server, whatever the page shows:
 *
 *  - Only an open case (latest run, vendor `needs_review`) can be decided; nobody reviews a vendor
 *    they own (separation of duties).
 *  - Approve needs every required checklist item that applies to this vendor ticked. Ticks are saved
 *    one by one in review_progress, so a sign-out never loses them.
 *  - A reason is required whenever the human decision differs from the AI recommendation, and for
 *    every rejection. Approving against an AI "reject" (a blocker) needs an admin.
 *  - With step-up enabled, the reviewer re-enters their password for every final decision.
 *  - Blockers: the vendor is told nothing until this human confirmation (the pipeline only records
 *    "under review"); a confirmed rejection sends the generic wording, never the fraud reason.
 *  - "Request info" puts exactly the items the reviewer picked on the vendor's fix list.
 */
import { decryptAccountNumber } from "@/lib/crypto/bank";
import { createRun } from "@/lib/pipeline/orchestrator";
import type { Db } from "@/lib/pipeline/types";
import { recordHumanDecision, type HumanDecision } from "./decide";
import { openCases, redistributeFrom } from "./assign";
import { FIELD_LABELS, SLOT_INFO, type DocumentSlot, type FieldKey } from "@/lib/vendor/form";

export type ChecklistItem = { key: string; label: string; required: boolean; applies_when: { entity_types?: string[] } | null };
/** `seq`: the browser's rising sequence for that item (tick-queue.ts); an older one never overwrites a newer one. */
export type Ticks = Record<string, { checked: boolean; by: string; at: string; seq?: number }>;

export class CaseError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "CaseError";
  }
}

export function applicableItems(items: ChecklistItem[], entityType: string | null | undefined): ChecklistItem[] {
  return items.filter((i) => !i.applies_when?.entity_types?.length || (entityType && i.applies_when.entity_types.includes(entityType)));
}

export function missingRequired(items: ChecklistItem[], ticks: Ticks): ChecklistItem[] {
  return items.filter((i) => i.required && !ticks[i.key]?.checked);
}

export async function activeChecklist(db: Db): Promise<{ version: number | null; items: ChecklistItem[] }> {
  const { data } = await db.from("checklist_config").select("version, items").eq("is_active", true).maybeSingle();
  return { version: data?.version ?? null, items: (data?.items ?? []) as ChecklistItem[] };
}

export async function loadTicks(db: Db, runId: string): Promise<Ticks> {
  const { data } = await db.from("review_progress").select("checklist").eq("run_id", runId).maybeSingle();
  return (data?.checklist ?? {}) as Ticks;
}

/** Separation of duties (Section 13): nobody reviews a vendor they submitted or invited. */
export function assertIndependent(c: { ownerProfileId: string; invitedBy: string | null }, actorId: string) {
  if (c.ownerProfileId === actorId) throw new CaseError("You can't review an application you submitted.");
  if (c.invitedBy === actorId) throw new CaseError("You invited this vendor, so someone else must review and approve it.");
}

async function requireOpenCase(db: Db, runId: string) {
  const c = (await openCases(db)).find((x) => x.runId === runId);
  if (!c) throw new CaseError("This case is no longer open (it was decided, re-run or sent back to the vendor).");
  return c;
}

/** Save one checklist tick immediately (Section 7.1 "saved on every tick"). */
export async function tickChecklist(db: Db, input: { runId: string; actorId: string; key: string; checked: boolean; seq?: number; now?: Date }): Promise<Ticks> {
  return tickChecklistItems(db, { runId: input.runId, actorId: input.actorId, now: input.now, items: [{ key: input.key, checked: input.checked, seq: input.seq }] });
}

/**
 * Save several ticks in one write (the case view sends everything still pending at once, so a
 * reload has the shortest possible window). Last action wins per item: an item whose `seq` is not
 * newer than the stored one is left as it is.
 */
export async function tickChecklistItems(db: Db, input: { runId: string; actorId: string; items: { key: string; checked: boolean; seq?: number }[]; now?: Date }): Promise<Ticks> {
  const c = await requireOpenCase(db, input.runId);
  assertIndependent(c, input.actorId);
  const { items: config } = await activeChecklist(db);
  for (const i of input.items) if (!config.some((x) => x.key === i.key)) throw new CaseError("Unknown checklist item.");
  const at = (input.now ?? new Date()).toISOString();
  const current = await loadTicks(db, input.runId);
  const ticks: Ticks = { ...current };
  const applied: { key: string; checked: boolean }[] = [];
  for (const i of input.items) {
    const stored = ticks[i.key]?.seq;
    if (i.seq !== undefined && stored !== undefined && stored >= i.seq) continue; // stale
    ticks[i.key] = { checked: i.checked, by: input.actorId, at, ...(i.seq !== undefined ? { seq: i.seq } : {}) };
    applied.push(i);
  }
  if (!applied.length) return current;
  const { error } = await db.from("review_progress").upsert({ run_id: input.runId, checklist: ticks, updated_by: input.actorId, updated_at: at }, { onConflict: "run_id" });
  if (error) throw new Error(`Could not save the tick: ${error.message}`);
  await db.from("audit_log").insert(applied.map((i) => ({ actor_id: input.actorId, actor_role: "staff", action: i.checked ? "checklist.ticked" : "checklist.unticked", entity: "run", entity_id: input.runId, after: { item: i.key } })));
  return ticks;
}

export const AI_TO_HUMAN: Record<string, HumanDecision> = { approve: "approved", reject: "rejected", request_info: "pending" };

export type DecideInput = {
  runId: string;
  actor: { id: string; role: "reviewer" | "admin"; email: string | null };
  decision: HumanDecision;
  reason: string;
  /** "Request info": fields ("gstin", "bank.ifsc"…) or document slots ("doc:pan_card") + one message. */
  request?: { targets: string[]; message: string };
  password?: string;
};

export async function decideCase(
  db: Db,
  input: DecideInput,
  deps: { stepUp: boolean; verifyPassword: (email: string, password: string) => Promise<boolean>; now?: Date },
): Promise<{ overrodeAi: boolean; recommendation: string | null }> {
  const now = deps.now ?? new Date();
  const c = await requireOpenCase(db, input.runId);
  assertIndependent(c, input.actor.id);

  const { data: stage } = await db.from("run_stages").select("output").eq("run_id", input.runId).eq("key", "decision").maybeSingle();
  const recommendation = ((stage?.output ?? {}) as { recommendation?: string }).recommendation ?? null;
  const aiSays = recommendation ? AI_TO_HUMAN[recommendation] : undefined;
  const overrides = !!aiSays && aiSays !== input.decision;
  const reason = input.reason.trim();

  if ((overrides || input.decision === "rejected") && reason.length < 5) {
    throw new CaseError(overrides ? "Explain why your decision differs from the AI recommendation." : "Give the reason for rejecting (internal note, never shown to the vendor).", "reason");
  }
  if (input.decision === "approved" && recommendation === "reject" && input.actor.role !== "admin") {
    throw new CaseError("Approving against a blocker (AI recommends reject) needs an admin.");
  }
  if (input.decision === "approved") {
    const { data: v } = await db.from("vendors").select("entity_type").eq("id", c.vendorId).maybeSingle();
    const items = applicableItems((await activeChecklist(db)).items, v?.entity_type);
    const missing = missingRequired(items, await loadTicks(db, input.runId));
    if (missing.length) throw new CaseError(`Tick every required checklist item first: ${missing.map((m) => m.label).join(", ")}.`, "checklist");
  }
  const targets = (input.request?.targets ?? []).filter((t) => t.startsWith("doc:") ? t.slice(4) in SLOT_INFO : t in FIELD_LABELS);
  if (input.decision === "pending" && (!targets.length || (input.request?.message ?? "").trim().length < 5)) {
    throw new CaseError("Pick what the vendor must change and write the message they'll see.", "request");
  }
  if (deps.stepUp) {
    if (!input.password || !input.actor.email || !(await deps.verifyPassword(input.actor.email, input.password))) {
      await db.from("audit_log").insert({ actor_id: input.actor.id, actor_role: input.actor.role, action: "auth.step_up_failed", entity: "run", entity_id: input.runId, after: { decision: input.decision } });
      throw new CaseError("Password incorrect. Re-enter your password to confirm this decision.", "password");
    }
    await db.from("profiles").update({ last_reauth_at: now.toISOString() }).eq("id", input.actor.id);
  }

  if (input.decision === "pending") {
    const message = input.request!.message.trim().slice(0, 500);
    const rows = targets.map((t) => {
      const slot = t.startsWith("doc:") ? (t.slice(4) as DocumentSlot) : null;
      const label = slot ? SLOT_INFO[slot].label : FIELD_LABELS[t as FieldKey];
      return {
        run_id: input.runId,
        stage_key: "decision",
        check_code: "REVIEWER_REQUEST",
        severity: "fixable",
        field: slot ? null : t,
        evidence: slot ? { slot } : null,
        internal_message: `Reviewer asked for: ${label}. ${reason}`.trim(),
        // Staff-written, vendor-facing. Prefixed per item so the fix list keeps one line per target.
        vendor_message: `${label}: ${message}`,
      };
    });
    const { error } = await db.from("findings").insert(rows);
    if (error) throw new Error(`Could not record the request: ${error.message}`);
  }

  const ticks = await loadTicks(db, input.runId);
  const res = await recordHumanDecision(db, {
    runId: input.runId,
    reviewerId: input.actor.id,
    reviewerRole: input.actor.role,
    decision: input.decision,
    reason: reason || (aiSays === input.decision ? "Agreed with the AI recommendation." : ""),
    checklist: ticks,
    now,
  });
  return { overrodeAi: res.overrodeAi, recommendation };
}

/**
 * Re-run all 14 stages on the same submission (e.g. after the registry or the AI comes back).
 * Documents keep their stored AI reading (same bytes → no second AI call), so a re-run repeats every
 * deterministic check and only re-reads documents that failed — or all of them with `freshAi`.
 */
export async function rerunCase(db: Db, input: { runId: string; actorId: string; freshAi?: boolean; now?: Date }): Promise<{ runId: string }> {
  const { data: run } = await db.from("runs").select("id, submission_id, status").eq("id", input.runId).maybeSingle();
  if (!run) throw new CaseError("Run not found.");
  const { data: sub } = await db.from("submissions").select("vendor_id").eq("id", run.submission_id).single();
  const { data: v } = await db.from("vendors").select("status").eq("id", sub!.vendor_id).single();
  const { data: latest } = await db.from("submissions").select("id").eq("vendor_id", sub!.vendor_id).order("version", { ascending: false }).limit(1).single();
  if (latest!.id !== run.submission_id) throw new CaseError("The vendor has resubmitted since this run; re-run their latest version instead.");
  if (!(v!.status === "needs_review" || run.status === "failed")) throw new CaseError(`A ${String(v!.status).replace("_", " ")} application can't be re-run from here.`);
  if (input.freshAi) await db.from("documents").update({ ai_reading: null }).eq("submission_id", run.submission_id);
  await db.from("vendors").update({ status: "processing" }).eq("id", sub!.vendor_id);
  const created = await createRun(db, { submissionId: run.submission_id, trigger: "manual_rerun", idempotencyKey: `rerun-${input.runId}-${(input.now ?? new Date()).getTime()}` });
  await db.from("audit_log").insert({ actor_id: input.actorId, actor_role: "staff", action: "run.rerun", entity: "run", entity_id: input.runId, after: { new_run: created.runId, fresh_ai: !!input.freshAi } });
  return { runId: created.runId };
}

/** Section 13: the full account number, admin only, every view audited. */
export async function revealAccountNumber(db: Db, input: { vendorId: string; actor: { id: string; role: string } }): Promise<string> {
  if (input.actor.role !== "admin") throw new CaseError("Only an admin can view the full account number.");
  const { data } = await db.from("bank_accounts").select("account_number_encrypted").eq("vendor_id", input.vendorId).maybeSingle();
  if (!data?.account_number_encrypted) throw new CaseError("No bank account on file.");
  await db.from("audit_log").insert({ actor_id: input.actor.id, actor_role: "admin", action: "bank.full_number_viewed", entity: "vendor", entity_id: input.vendorId, after: {} });
  return decryptAccountNumber(data.account_number_encrypted);
}

/** Availability (Section 7.1): out of office redistributes open cases now; new cases skip them. */
export async function setAvailability(db: Db, input: { profileId: string; actorId: string; outOfOffice?: boolean; muteNonUrgent?: boolean; now?: Date }): Promise<{ moved: number }> {
  const patch: Record<string, boolean> = {};
  if (input.outOfOffice !== undefined) patch.is_out_of_office = input.outOfOffice;
  if (input.muteNonUrgent !== undefined) patch.mute_non_urgent = input.muteNonUrgent;
  const { data: before } = await db.from("profiles").select("is_out_of_office, mute_non_urgent").eq("id", input.profileId).single();
  await db.from("profiles").update(patch).eq("id", input.profileId);
  await db.from("audit_log").insert({ actor_id: input.actorId, actor_role: "staff", action: "profile.availability", entity: "profile", entity_id: input.profileId, before, after: patch });
  const moved = input.outOfOffice ? await redistributeFrom(db, input.profileId, input.actorId, input.now) : 0;
  return { moved };
}

/** Demo mode only (E15 without waiting): move a case's review window so it sits at `fraction` of its SLA. */
export async function ageCaseForDemo(db: Db, input: { runId: string; fraction: number; actorId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const { data: r } = await db.from("runs").select("entered_review_at, due_at").eq("id", input.runId).single();
  if (!r?.entered_review_at || !r.due_at) throw new CaseError("This case has no deadline.");
  const window = new Date(r.due_at).getTime() - new Date(r.entered_review_at).getTime();
  const entered = new Date(now.getTime() - input.fraction * window);
  await db.from("runs").update({ entered_review_at: entered.toISOString(), due_at: new Date(entered.getTime() + window).toISOString() }).eq("id", input.runId);
  await db.from("audit_log").insert({ actor_id: input.actorId, actor_role: "staff", action: "demo.case_aged", entity: "run", entity_id: input.runId, before: r, after: { fraction: input.fraction } });
}
