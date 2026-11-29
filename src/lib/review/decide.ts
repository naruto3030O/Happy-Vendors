/**
 * Record a human reviewer's final decision on a run (Section 7: the human confirms; Section 13:
 * every decision is audited). Phase 5 uses it to put the demo database into the Section 18 state
 * ("F1 already approved"); the Phase 7 case view will call the same function after checklist and
 * step-up checks.
 */
import { DEFAULT_CHECKLIST } from "@/lib/config/defaults";
import { composeVendorMessage } from "@/lib/pipeline/stages/outcome";
import type { Db, Finding } from "@/lib/pipeline/types";
import { deliverVendorMessage } from "@/lib/email/vendor-message";
import { clearCaseNotifications } from "./assign";

export type HumanDecision = "approved" | "rejected" | "pending";

export async function recordHumanDecision(
  db: Db,
  input: {
    runId: string;
    reviewerId: string;
    reviewerRole?: "reviewer" | "admin";
    decision: HumanDecision;
    reason: string;
    /** The ticks the reviewer actually made; omitted only by demo:reset (seeding F1 as approved). */
    checklist?: Record<string, { checked: boolean; by: string; at: string }>;
    now?: Date;
  },
): Promise<{ reviewId: string; overrodeAi: boolean }> {
  const now = (input.now ?? new Date()).toISOString();
  const { data: run } = await db.from("runs").select("id, submission_id, decision").eq("id", input.runId).single();
  if (!run) throw new Error("Run not found");
  const { data: sub } = await db.from("submissions").select("vendor_id, form_data").eq("id", run.submission_id).single();
  const { data: stage } = await db.from("run_stages").select("output").eq("run_id", input.runId).eq("key", "decision").maybeSingle();
  const recommendation = (stage?.output as { recommendation?: string } | null)?.recommendation;
  const expected = { approve: "approved", reject: "rejected", request_info: "pending" }[recommendation ?? ""];
  const overrodeAi = !!expected && expected !== input.decision;

  const checklist = input.checklist ?? Object.fromEntries(DEFAULT_CHECKLIST.map((i) => [i.key, { checked: true, by: input.reviewerId, at: now }]));
  const { data: review, error } = await db
    .from("reviews")
    .insert({ run_id: input.runId, reviewer_id: input.reviewerId, checklist, decision: input.decision, reason: input.reason, overrode_ai: overrodeAi, created_at: now })
    .select("id")
    .single();
  if (error || !review) throw new Error(`Could not record review: ${error?.message}`);

  await db.from("vendors").update({ status: input.decision }).eq("id", sub!.vendor_id);
  // The case is closed: its reminders and "Action required" notifications are no longer actionable.
  await clearCaseNotifications(db, input.runId, { now: input.now });
  const { data: findings } = await db.from("findings").select("*").eq("run_id", input.runId);
  const form = (sub!.form_data ?? {}) as { contact_name?: string; legal_name?: string };
  const msg = composeVendorMessage((findings ?? []) as Finding[], { vendorStatus: input.decision, dueAt: null }, String(form.contact_name ?? form.legal_name ?? ""));
  await deliverVendorMessage(db, { vendorId: sub!.vendor_id, runId: input.runId, msg, now: input.now });
  await db.from("audit_log").insert({
    actor_id: input.reviewerId,
    actor_role: input.reviewerRole ?? "reviewer",
    action: `review.${input.decision}`,
    entity: "run",
    entity_id: input.runId,
    after: { decision: input.decision, reason: input.reason, recommendation: recommendation ?? null, overrode_ai: overrodeAi },
  });
  return { reviewId: review.id, overrodeAi };
}
