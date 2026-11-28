/**
 * The reviewer queue (Sections 12, 14): open human cases, ordered by trust-weighted priority.
 *
 * Priority shown = the pipeline's score with the waiting-time points recomputed NOW (+2 per hour in
 * review, capped), so a small vendor keeps climbing while it waits (no starvation). Priority changes
 * order only — every case gets the same checks.
 */
import type { Db } from "@/lib/pipeline/types";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { slaElapsed } from "./sla";
import { openCases, type OpenCase } from "./assign";

export type QueueRow = OpenCase & {
  effectivePriority: number;
  agingPoints: number;
  recommendation: string | null;
  slaFraction: number | null;
  sla: "breached" | "urgent" | "half" | "ok" | "no_deadline";
  waitingMs: number;
};

export type QueueFilters = { view?: string; tier?: string; sla?: string; age?: string };

export function livePriority(c: Pick<OpenCase, "priorityScore" | "priorityReasons" | "enteredAt">, now: Date, aging = DEFAULT_RULES.priority_weights.aging) {
  const stored = c.priorityReasons.find((r) => r.signal === "Waiting time")?.points ?? 0;
  const hours = Math.max(0, (now.getTime() - new Date(c.enteredAt).getTime()) / 3_600_000);
  const agingPoints = Math.min(aging.max, Math.floor(hours) * aging.points_per_hour);
  return { effective: Math.min(100, c.priorityScore - stored + agingPoints), agingPoints };
}

export function slaBand(fraction: number | null): QueueRow["sla"] {
  if (fraction === null) return "no_deadline";
  if (fraction >= 1) return "breached";
  if (fraction >= 0.8) return "urgent";
  if (fraction >= 0.5) return "half";
  return "ok";
}

export async function loadQueue(db: Db, me: string, f: QueueFilters, now = new Date()): Promise<QueueRow[]> {
  const cases = await openCases(db);
  const { data: stages } = cases.length
    ? await db.from("run_stages").select("run_id, output").eq("key", "decision").in("run_id", cases.map((c) => c.runId))
    : { data: [] };
  const rec = new Map((stages ?? []).map((s) => [s.run_id as string, ((s.output ?? {}) as { recommendation?: string }).recommendation ?? null]));
  let rows: QueueRow[] = cases.map((c) => {
    const p = livePriority(c, now);
    const fraction = c.dueAt ? slaElapsed(c.enteredAt, c.dueAt, now) : null;
    return { ...c, effectivePriority: p.effective, agingPoints: p.agingPoints, recommendation: rec.get(c.runId) ?? null, slaFraction: fraction, sla: slaBand(fraction), waitingMs: now.getTime() - new Date(c.enteredAt).getTime() };
  });
  if (f.view === "mine") rows = rows.filter((r) => r.assignedTo === me);
  if (f.view === "unassigned") rows = rows.filter((r) => !r.assignedTo);
  if (f.tier && ["tier1", "high", "standard"].includes(f.tier)) rows = rows.filter((r) => r.tier === f.tier);
  if (f.sla === "breached") rows = rows.filter((r) => r.sla === "breached");
  if (f.sla === "at_risk") rows = rows.filter((r) => r.sla === "urgent" || r.sla === "breached");
  if (f.age === "24h") rows = rows.filter((r) => r.waitingMs >= 24 * 3_600_000);
  if (f.age === "48h") rows = rows.filter((r) => r.waitingMs >= 48 * 3_600_000);
  // Highest priority first; ties → closest deadline.
  return rows.sort((a, b) => b.effectivePriority - a.effectivePriority || String(a.dueAt).localeCompare(String(b.dueAt)));
}
