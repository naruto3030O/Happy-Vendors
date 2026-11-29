/**
 * Who owns each human case (Section 7.1).
 *
 * An "open case" is the latest run of a vendor whose status is `needs_review` and that has entered
 * review. Load = number of open cases assigned. New and redistributed cases go to the active
 * reviewer (not out of office) with the fewest open cases; admins only when there's no reviewer.
 * Never the vendor's own account (separation of duties).
 */
import type { Db } from "@/lib/pipeline/types";
import { istDeadline, notifyStaff } from "./notify";

export type OpenCase = {
  runId: string;
  vendorId: string;
  legalName: string;
  ownerProfileId: string;
  /** The employee who invited this vendor (Phase 7.5) — they may never review or approve it. */
  invitedBy: string | null;
  assignedTo: string | null;
  enteredAt: string;
  dueAt: string | null;
  tier: "tier1" | "high" | "standard";
  priorityScore: number;
  priorityReasons: { signal: string; points: number; detail: string }[];
};

/** Separate queries (no nested embeds) so the same code runs on the in-memory test database. */
export async function openCases(db: Db): Promise<OpenCase[]> {
  const { data: vendors } = await db.from("vendors").select("id, legal_name, owner_profile_id, priority_score, priority_reasons, invite_id").eq("status", "needs_review");
  if (!vendors?.length) return [];
  const inviteIds = vendors.map((v) => v.invite_id).filter(Boolean) as string[];
  const { data: invites } = inviteIds.length ? await db.from("vendor_invites").select("id, requested_by").in("id", inviteIds) : { data: [] };
  const inviterOf = new Map((invites ?? []).map((i) => [i.id as string, i.requested_by as string]));
  const { data: subs } = await db.from("submissions").select("id, vendor_id").in("vendor_id", vendors.map((v) => v.id));
  if (!subs?.length) return [];
  const { data: runs } = await db
    .from("runs")
    .select("id, submission_id, created_at, status, entered_review_at, due_at, sla_tier, assigned_to")
    .in("submission_id", subs.map((s) => s.id))
    .order("created_at", { ascending: false });
  const vendorOfSub = new Map(subs.map((s) => [s.id, s.vendor_id as string]));
  const seen = new Set<string>();
  const out: OpenCase[] = [];
  for (const r of runs ?? []) {
    const vid = vendorOfSub.get(r.submission_id)!;
    if (seen.has(vid)) continue; // latest run per vendor only
    seen.add(vid);
    if (r.status !== "completed" || !r.entered_review_at) continue;
    const v = vendors.find((x) => x.id === vid)!;
    out.push({
      runId: r.id,
      vendorId: vid,
      legalName: v.legal_name ?? "—",
      ownerProfileId: v.owner_profile_id,
      invitedBy: v.invite_id ? (inviterOf.get(v.invite_id) ?? null) : null,
      assignedTo: r.assigned_to,
      enteredAt: r.entered_review_at,
      dueAt: r.due_at,
      tier: (r.sla_tier ?? "standard") as OpenCase["tier"],
      priorityScore: v.priority_score ?? 0,
      priorityReasons: (v.priority_reasons ?? []) as OpenCase["priorityReasons"],
    });
  }
  return out;
}

export async function pickReviewer(db: Db, opts: { exclude?: string[]; cases?: OpenCase[] } = {}): Promise<{ id: string; full_name: string | null } | null> {
  const { data: staff } = await db.from("profiles").select("id, full_name, role, is_out_of_office, status").in("role", ["reviewer", "admin"]).eq("is_out_of_office", false);
  const candidates = (staff ?? []).filter((s) => s.status !== "deactivated" && !(opts.exclude ?? []).includes(s.id));
  const pool = candidates.some((s) => s.role === "reviewer") ? candidates.filter((s) => s.role === "reviewer") : candidates;
  if (!pool.length) return null;
  const cases = opts.cases ?? (await openCases(db));
  const load = (id: string) => cases.filter((c) => c.assignedTo === id).length;
  const best = [...pool].sort((a, b) => load(a.id) - load(b.id) || String(a.full_name).localeCompare(String(b.full_name)))[0];
  return { id: best.id, full_name: best.full_name };
}

/** Assign (or reassign) a case and tell the new owner. Audited with who did it and why. */
/**
 * A case's "Action required" notifications stop being actionable once the case closes (decided,
 * resubmitted, re-run) or moves to someone else: mark them read so the inbox and the unread badge
 * match the queue. `recipientId` limits it to one person (the previous owner on a reassignment).
 */
export async function clearCaseNotifications(db: Db, runId: string, opts: { recipientId?: string; now?: Date } = {}) {
  let q = db.from("notifications").update({ read_at: (opts.now ?? new Date()).toISOString() }).eq("run_id", runId).is("read_at", null);
  if (opts.recipientId) q = q.eq("recipient_id", opts.recipientId);
  await q;
}

export async function assignCase(
  db: Db,
  input: { runId: string; reviewerId: string; actorId: string | null; reason: string; legalName: string; dueAt: string | null; now?: Date },
) {
  const now = input.now ?? new Date();
  const { data: before } = await db.from("runs").select("assigned_to").eq("id", input.runId).maybeSingle();
  if (before?.assigned_to === input.reviewerId) return;
  await db.from("runs").update({ assigned_to: input.reviewerId }).eq("id", input.runId);
  const re = !!before?.assigned_to;
  if (re) await clearCaseNotifications(db, input.runId, { recipientId: before!.assigned_to as string, now });
  await notifyStaff(
    db,
    {
      recipientId: input.reviewerId,
      runId: input.runId,
      type: re ? "reassigned" : "assigned",
      title: `Action required: ${input.legalName} needs your review — due by ${istDeadline(input.dueAt)}`,
      body: `${input.legalName} ${re ? "has been reassigned to you" : "is waiting for your review"} (${input.reason}). Due by ${istDeadline(input.dueAt)}.`,
      link: `/reviewer/cases/${input.runId}`,
    },
    now,
  );
  await db.from("audit_log").insert({
    actor_id: input.actorId,
    actor_role: input.actorId ? "staff" : "system",
    action: re ? "case.reassigned" : "case.assigned",
    entity: "run",
    entity_id: input.runId,
    before: { assigned_to: before?.assigned_to ?? null },
    after: { assigned_to: input.reviewerId, reason: input.reason },
  });
}

/** Out of office: move every open case of this reviewer to the least-loaded available reviewer. */
export async function redistributeFrom(db: Db, reviewerId: string, actorId: string | null, now = new Date()): Promise<number> {
  const cases = await openCases(db);
  let moved = 0;
  for (const c of cases.filter((x) => x.assignedTo === reviewerId)) {
    const to = await pickReviewer(db, { exclude: [reviewerId, c.ownerProfileId, ...(c.invitedBy ? [c.invitedBy] : [])], cases });
    if (!to) break;
    await assignCase(db, { runId: c.runId, reviewerId: to.id, actorId, reason: "previous reviewer is out of office", legalName: c.legalName, dueAt: c.dueAt, now });
    c.assignedTo = to.id; // keep the load count current within this loop
    moved++;
  }
  return moved;
}
