/**
 * The SLA sweep (Section 7.1), run every 15 minutes by /api/cron/sla (and on demand in demo mode).
 *
 *  1. Unassigned cases, and cases owned by someone now out of office, go to the least-loaded
 *     available reviewer.
 *  2. Per case, by share of its SLA window elapsed: ≥ 50 % reminder to the owner, ≥ 80 % "urgent" to the
 *     owner, ≥ 100 % breach escalation to every admin. Only the highest level reached is sent; lower
 *     levels it skipped are recorded as superseded, so they never fire later. Nothing is sent twice
 *     (unique (run, recipient, type) in `notifications`).
 *  3. From 9:30 IST, one daily digest per reviewer listing their open cases.
 */
import type { Db } from "@/lib/pipeline/types";
import { openCases, pickReviewer, assignCase, type OpenCase } from "./assign";
import { istDeadline, notifyStaff, type NoticeType } from "./notify";

export type SlaLevel = "reminder_50" | "urgent_80" | "breach_escalation";
const LEVELS: { type: SlaLevel; at: number }[] = [
  { type: "reminder_50", at: 0.5 },
  { type: "urgent_80", at: 0.8 },
  { type: "breach_escalation", at: 1 },
];

/** Share of the SLA window used (0 at entry, 1 at the deadline). */
export function slaElapsed(enteredAt: string, dueAt: string, now: Date): number {
  const start = new Date(enteredAt).getTime();
  const end = new Date(dueAt).getTime();
  if (!(end > start)) return 1;
  return (now.getTime() - start) / (end - start);
}

export function levelReached(fraction: number): SlaLevel | null {
  let hit: SlaLevel | null = null;
  for (const l of LEVELS) if (fraction >= l.at) hit = l.type;
  return hit;
}

/** IST calendar date (YYYY-MM-DD) and whether it's past 09:30 IST. */
export function istClock(now: Date): { date: string; pastDigestTime: boolean } {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  const date = ist.toISOString().slice(0, 10);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return { date, pastDigestTime: minutes >= 9 * 60 + 30 };
}

export type SweepReport = { closedNotificationsCleared: number; openCases: number; assigned: number; reassigned: number; reminders: number; urgent: number; breaches: number; digests: number; duplicatesSkipped: number };

/**
 * Unread notifications about cases that are no longer open (decided, resubmitted, deleted) are
 * marked read, so nobody is told to act on a closed case. Run by the 15-minute job, and whenever a
 * reviewer opens their inbox (`recipientId`), so a missed job can never leave a stale
 * "Action required" behind.
 */
export async function clearClosedCaseNotifications(db: Db, opts: { now?: Date; recipientId?: string; openRunIds?: Set<string> } = {}): Promise<number> {
  const open = opts.openRunIds ?? new Set((await openCases(db)).map((c) => c.runId));
  let q = db.from("notifications").select("id, run_id").is("read_at", null).not("run_id", "is", null);
  if (opts.recipientId) q = q.eq("recipient_id", opts.recipientId);
  const { data: unreadCase } = await q;
  const stale = (unreadCase ?? []).filter((n) => !open.has(n.run_id as string)).map((n) => n.id as string);
  if (stale.length) await db.from("notifications").update({ read_at: (opts.now ?? new Date()).toISOString() }).in("id", stale);
  return stale.length;
}

export async function slaSweep(db: Db, now = new Date(), opts: { digest?: boolean } = {}): Promise<SweepReport> {
  const report: SweepReport = { closedNotificationsCleared: 0, openCases: 0, assigned: 0, reassigned: 0, reminders: 0, urgent: 0, breaches: 0, digests: 0, duplicatesSkipped: 0 };
  const cases = await openCases(db);
  report.openCases = cases.length;

  // 0. Housekeeping: notifications about cases that are no longer open are marked read.
  report.closedNotificationsCleared = await clearClosedCaseNotifications(db, { now, openRunIds: new Set(cases.map((c) => c.runId)) });
  const { data: staff } = await db.from("profiles").select("id, full_name, role, is_out_of_office").in("role", ["reviewer", "admin"]);
  const away = new Set((staff ?? []).filter((s) => s.is_out_of_office).map((s) => s.id));
  const admins = (staff ?? []).filter((s) => s.role === "admin").map((s) => s.id);

  // 1. Ownership.
  for (const c of cases) {
    if (c.assignedTo && !away.has(c.assignedTo)) continue;
    const to = await pickReviewer(db, { exclude: [c.ownerProfileId, ...(c.invitedBy ? [c.invitedBy] : []), ...away], cases });
    if (!to) continue;
    const re = !!c.assignedTo;
    await assignCase(db, { runId: c.runId, reviewerId: to.id, actorId: null, reason: re ? "previous reviewer is out of office" : "auto-assigned", legalName: c.legalName, dueAt: c.dueAt, now });
    c.assignedTo = to.id;
    if (re) report.reassigned++;
    else report.assigned++;
  }

  // 2. Reminder ladder.
  for (const c of cases) {
    if (!c.dueAt) continue;
    const level = levelReached(slaElapsed(c.enteredAt, c.dueAt, now));
    if (!level) continue;
    const recipients = level === "breach_escalation" ? admins : c.assignedTo ? [c.assignedTo] : admins;
    const owner = staff?.find((s) => s.id === c.assignedTo)?.full_name ?? "unassigned";
    // The owner's lower rungs this sweep jumped over are recorded as superseded, so a stale
    // "50 %" reminder can never arrive after the "urgent" one.
    if (c.assignedTo) {
      const rank = LEVELS.findIndex((l) => l.type === level);
      for (const lower of LEVELS.slice(0, rank).filter((l) => l.type !== "breach_escalation")) {
        await db.from("notifications").upsert(
          { recipient_id: c.assignedTo, run_id: c.runId, type: lower.type, channel: "in_app", title: "Superseded", body: `Skipped: the case was already at a later SLA stage (${level}).`, link: `/reviewer/cases/${c.runId}`, sent_at: now.toISOString(), read_at: now.toISOString(), email_status: "superseded" },
          { onConflict: "run_id,recipient_id,type", ignoreDuplicates: true },
        );
      }
    }
    for (const r of recipients) {
      const res = await notifyStaff(db, ladderNotice(level, c, r, owner), now);
      if (res === "duplicate") report.duplicatesSkipped++;
      else if (level === "reminder_50") report.reminders++;
      else if (level === "urgent_80") report.urgent++;
      else report.breaches++;
    }
    if (level === "breach_escalation") {
      const { count } = await db.from("audit_log").select("id", { count: "exact", head: true }).eq("action", "sla.breached").eq("entity_id", c.runId);
      if (!count) await db.from("audit_log").insert({ actor_id: null, actor_role: "system", action: "sla.breached", entity: "run", entity_id: c.runId, after: { assigned_to: c.assignedTo, due_at: c.dueAt } });
    }
  }

  // 3. Daily digest.
  const clock = istClock(now);
  if (opts.digest !== false && clock.pastDigestTime) {
    const byOwner = new Map<string, OpenCase[]>();
    for (const c of cases) if (c.assignedTo && !away.has(c.assignedTo)) byOwner.set(c.assignedTo, [...(byOwner.get(c.assignedTo) ?? []), c]);
    for (const [owner, list] of byOwner) {
      list.sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
      const res = await notifyStaff(
        db,
        {
          recipientId: owner,
          runId: null,
          type: "daily_digest",
          digestDate: clock.date,
          title: `Your open cases today: ${list.length}`,
          body: list.map((c, i) => `${i + 1}. ${c.legalName} — due ${istDeadline(c.dueAt)}`).join("\n"),
          link: "/reviewer",
        },
        now,
      );
      if (res === "duplicate") report.duplicatesSkipped++;
      else report.digests++;
    }
  }
  return report;
}

function ladderNotice(level: SlaLevel, c: OpenCase, recipientId: string, ownerName: string) {
  const due = istDeadline(c.dueAt);
  const text: Record<SlaLevel, { title: string; body: string }> = {
    reminder_50: { title: `Reminder: ${c.legalName} is due by ${due}`, body: `Half of the review time for ${c.legalName} has passed. Due by ${due}.` },
    urgent_80: { title: `Urgent: ${c.legalName} is due by ${due}`, body: `Most of the review time for ${c.legalName} has passed. Please decide before ${due}.` },
    breach_escalation: { title: `SLA breached: ${c.legalName} (owner: ${ownerName})`, body: `${c.legalName} passed its review deadline (${due}). Owner: ${ownerName}. Reassign it or decide it from the case page.` },
  };
  return { recipientId, runId: c.runId, type: level as NoticeType, link: `/reviewer/cases/${c.runId}`, ...text[level] };
}
