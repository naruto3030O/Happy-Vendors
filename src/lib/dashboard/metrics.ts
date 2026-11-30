/**
 * Dashboard metrics (CLAUDE.md Section 14 admin dashboard, Section 7.1 metrics).
 * Pure functions over plain rows so every number is unit-tested and explainable.
 *
 * Definitions (say these to a buyer):
 *  - Outcome of a run: a human review decision if one exists, else what the engine decided;
 *    queued/running = "in progress", crashed = "failed".
 *  - Human lane: the engine routed the run to a person (runs.entered_review_at is set).
 *    Auto: the engine finished without a person (sent back to the vendor, or auto-approved).
 *  - Time to decision: from the run starting to the decision — run finish for auto runs, the
 *    reviewer's decision for human-lane runs. Human runs still waiting are excluded (and counted).
 *  - Pending ageing: how long vendors in "pending" have been waiting on themselves since we
 *    asked them to fix something (latest run's finish).
 */

export type Outcome = "approved" | "pending" | "needs_review" | "rejected" | "in_progress" | "failed";
export const OUTCOMES: Outcome[] = ["approved", "pending", "needs_review", "rejected", "in_progress", "failed"];
/** One wording for a run's own outcome: run history rows and the dashboard totals both use it. */
export const OUTCOME_LABEL: Record<Outcome, string> = {
  approved: "Approved",
  pending: "Sent back for fixes",
  needs_review: "Waiting for a reviewer",
  rejected: "Rejected",
  in_progress: "Checks running",
  failed: "Checks failed",
};

/** Runs with their own outcome attached (the run history and the dashboard count the same thing). */
export function withOutcomes<R extends RunRec>(runs: R[], reviews: Map<string, ReviewRec>): (R & { outcome: Outcome })[] {
  return runs.map((r) => ({ ...r, outcome: outcomeOf(r, reviews.get(r.id)) }));
}

export type Tier = "tier1" | "high" | "standard";
export const TIER_LABEL: Record<Tier, string> = { tier1: "Tier 1 (strategic)", high: "High priority", standard: "Standard" };

export type RunRec = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  decision: "approved" | "pending" | "rejected" | "needs_review" | null;
  trigger: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  entered_review_at: string | null;
  due_at: string | null;
  sla_tier: string | null;
  assigned_to: string | null;
  vendor: { id: string; legal_name: string | null; gstin: string | null; status: string; priority_score: number; is_strategic: boolean };
};
export type ReviewRec = { run_id: string; decision: "approved" | "rejected" | "pending" | null; created_at: string };
export type FindingRec = { run_id: string; check_code: string; severity: "info" | "fixable" | "review" | "blocker" };

const DAY = 86_400_000;
const SEV_RANK = { info: 0, fixable: 1, review: 2, blocker: 3 } as const;

/** Final human decision per run (earliest review that carries a decision). */
export function reviewDecisions(reviews: ReviewRec[]): Map<string, ReviewRec> {
  const m = new Map<string, ReviewRec>();
  for (const r of reviews) {
    if (!r.decision) continue;
    const prev = m.get(r.run_id);
    if (!prev || r.created_at < prev.created_at) m.set(r.run_id, r);
  }
  return m;
}

export function outcomeOf(run: RunRec, decided?: ReviewRec): Outcome {
  if (decided?.decision) return decided.decision;
  if (run.status === "queued" || run.status === "running") return "in_progress";
  if (run.status === "failed") return "failed";
  return run.decision ?? "needs_review";
}

export function tierOf(run: RunRec): Tier {
  if (run.sla_tier === "tier1" || run.sla_tier === "high" || run.sla_tier === "standard") return run.sla_tier;
  if (run.vendor.is_strategic) return "tier1";
  return run.vendor.priority_score >= 50 ? "high" : "standard";
}

/** Calendar day in IST (store UTC, display IST — Section 17). */
export function istDay(iso: string | Date): string {
  const d = new Date(typeof iso === "string" ? iso : iso.getTime());
  return new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

export function latestRunPerVendor(runs: RunRec[]): RunRec[] {
  const m = new Map<string, RunRec>();
  for (const r of runs) {
    const prev = m.get(r.vendor.id);
    if (!prev || r.created_at > prev.created_at) m.set(r.vendor.id, r);
  }
  return [...m.values()];
}

// ───────────────────────────────────────────────────────────── metrics

export type DayBucket = { day: string; total: number; counts: Record<Outcome, number> };

export function runsOverTime(runs: RunRec[], reviews: Map<string, ReviewRec>, now: Date, days = 14): DayBucket[] {
  const out: DayBucket[] = [];
  const index = new Map<string, DayBucket>();
  for (let i = days - 1; i >= 0; i--) {
    const day = istDay(new Date(now.getTime() - i * DAY));
    const b: DayBucket = { day, total: 0, counts: Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<Outcome, number> };
    out.push(b);
    index.set(day, b);
  }
  for (const r of runs) {
    const b = index.get(istDay(r.created_at));
    if (!b) continue;
    b.counts[outcomeOf(r, reviews.get(r.id))]++;
    b.total++;
  }
  return out;
}

export function countsByOutcome(runs: RunRec[], reviews: Map<string, ReviewRec>): Record<Outcome, number> {
  const c = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<Outcome, number>;
  for (const r of runs) c[outcomeOf(r, reviews.get(r.id))]++;
  return c;
}

export function autoVsHuman(runs: RunRec[]) {
  const done = runs.filter((r) => r.status === "completed");
  const human = done.filter((r) => r.entered_review_at).length;
  return { auto: done.length - human, human, total: done.length };
}

export type TimeStat = { avgMs: number | null; n: number };
export type TimeToDecision = {
  overall: TimeStat;
  auto: TimeStat;
  human: TimeStat;
  awaitingHuman: number;
  byTier: Record<Tier, TimeStat>;
};

export function timeToDecision(runs: RunRec[], reviews: Map<string, ReviewRec>): TimeToDecision {
  const acc = () => ({ sum: 0, n: 0 });
  const overall = acc(), auto = acc(), human = acc();
  const byTier = { tier1: acc(), high: acc(), standard: acc() };
  let awaitingHuman = 0;
  for (const r of runs) {
    if (r.status !== "completed") continue;
    const start = new Date(r.started_at ?? r.created_at).getTime();
    let end: number | null = null;
    if (r.entered_review_at) {
      const rev = reviews.get(r.id);
      if (rev) end = new Date(rev.created_at).getTime();
      else awaitingHuman++;
    } else if (r.finished_at) end = new Date(r.finished_at).getTime();
    if (end === null || end < start) continue;
    const ms = end - start;
    for (const a of [overall, r.entered_review_at ? human : auto, byTier[tierOf(r)]]) {
      a.sum += ms;
      a.n++;
    }
  }
  const stat = (a: { sum: number; n: number }): TimeStat => ({ avgMs: a.n ? Math.round(a.sum / a.n) : null, n: a.n });
  return {
    overall: stat(overall),
    auto: stat(auto),
    human: stat(human),
    awaitingHuman,
    byTier: { tier1: stat(byTier.tier1), high: stat(byTier.high), standard: stat(byTier.standard) },
  };
}

export type CheckStat = { check_code: string; severity: FindingRec["severity"]; runs: number; share: number };

/** Checks that most often stop a run (non-info findings), by number of runs affected. */
export function topFailingChecks(findings: FindingRec[], completedRuns: number, limit = 8): CheckStat[] {
  const m = new Map<string, { runs: Set<string>; severity: FindingRec["severity"] }>();
  for (const f of findings) {
    if (f.severity === "info") continue;
    const e = m.get(f.check_code) ?? { runs: new Set<string>(), severity: f.severity };
    e.runs.add(f.run_id);
    if (SEV_RANK[f.severity] > SEV_RANK[e.severity]) e.severity = f.severity;
    m.set(f.check_code, e);
  }
  return [...m.entries()]
    .map(([check_code, e]) => ({ check_code, severity: e.severity, runs: e.runs.size, share: completedRuns ? e.runs.size / completedRuns : 0 }))
    .sort((a, b) => b.runs - a.runs || a.check_code.localeCompare(b.check_code))
    .slice(0, limit);
}

export const AGE_BUCKETS = ["< 1 day", "1–3 days", "3–7 days", "7–14 days", "14+ days"] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

export function ageBucket(ms: number): AgeBucket {
  const d = ms / DAY;
  if (d < 1) return "< 1 day";
  if (d < 3) return "1–3 days";
  if (d < 7) return "3–7 days";
  if (d < 14) return "7–14 days";
  return "14+ days";
}

export type PendingItem = { vendorId: string; legalName: string; runId: string; since: string; ageMs: number; bucket: AgeBucket };

/** Vendors currently waiting on themselves (status pending), oldest first. */
export function pendingAgeing(runs: RunRec[], now: Date) {
  const items: PendingItem[] = latestRunPerVendor(runs)
    .filter((r) => r.vendor.status === "pending")
    .map((r) => {
      const since = r.finished_at ?? r.created_at;
      const ageMs = Math.max(0, now.getTime() - new Date(since).getTime());
      return { vendorId: r.vendor.id, legalName: r.vendor.legal_name ?? "—", runId: r.id, since, ageMs, bucket: ageBucket(ageMs) };
    })
    .sort((a, b) => b.ageMs - a.ageMs);
  const buckets = Object.fromEntries(AGE_BUCKETS.map((b) => [b, 0])) as Record<AgeBucket, number>;
  for (const i of items) buckets[i.bucket]++;
  return { items, buckets };
}

export type SlaState = "breached" | "due_soon" | "on_track" | "no_deadline";
export type OpenCase = {
  runId: string;
  vendorId: string;
  legalName: string;
  assignedTo: string | null;
  tier: Tier;
  enteredAt: string | null;
  dueAt: string | null;
  msLeft: number | null;
  sla: SlaState;
};

/** "Due soon" = less than 20% of the SLA window left (the 80% "urgent" line in Section 7.1). */
export function slaState(enteredAt: string | null, dueAt: string | null, now: Date): SlaState {
  if (!dueAt) return "no_deadline";
  const due = new Date(dueAt).getTime();
  if (now.getTime() >= due) return "breached";
  const start = enteredAt ? new Date(enteredAt).getTime() : due;
  const window = Math.max(1, due - start);
  return (due - now.getTime()) / window < 0.2 ? "due_soon" : "on_track";
}

/** Human-lane cases still waiting for a reviewer (latest run per vendor only), most urgent first. */
export function openReviewCases(runs: RunRec[], reviews: Map<string, ReviewRec>, now: Date): OpenCase[] {
  return latestRunPerVendor(runs)
    .filter((r) => r.status === "completed" && r.entered_review_at && !reviews.has(r.id) && r.vendor.status === "needs_review")
    .map((r) => ({
      runId: r.id,
      vendorId: r.vendor.id,
      legalName: r.vendor.legal_name ?? "—",
      assignedTo: r.assigned_to,
      tier: tierOf(r),
      enteredAt: r.entered_review_at,
      dueAt: r.due_at,
      msLeft: r.due_at ? new Date(r.due_at).getTime() - now.getTime() : null,
      sla: slaState(r.entered_review_at, r.due_at, now),
    }))
    .sort((a, b) => (a.msLeft ?? Infinity) - (b.msLeft ?? Infinity));
}

export function workloadByReviewer(cases: OpenCase[]) {
  const m = new Map<string | null, { open: number; breached: number }>();
  for (const c of cases) {
    const e = m.get(c.assignedTo) ?? { open: 0, breached: 0 };
    e.open++;
    if (c.sla === "breached") e.breached++;
    m.set(c.assignedTo, e);
  }
  return [...m.entries()].map(([assignedTo, v]) => ({ assignedTo, ...v })).sort((a, b) => b.open - a.open);
}

/**
 * Section 7.1 metrics: of the human decisions made, how many were on time (decided at or before the
 * case's due_at), late decisions per reviewer, and the average time cases spent in human review.
 */
export function slaCompliance(runs: RunRec[], reviews: Map<string, ReviewRec>) {
  let decided = 0;
  let onTime = 0;
  let inReviewMs = 0;
  const lateBy = new Map<string | null, number>();
  for (const r of runs) {
    const rev = reviews.get(r.id);
    if (!rev || !r.entered_review_at) continue;
    decided++;
    inReviewMs += Math.max(0, new Date(rev.created_at).getTime() - new Date(r.entered_review_at).getTime());
    if (!r.due_at || rev.created_at <= r.due_at) onTime++;
    else lateBy.set(r.assigned_to, (lateBy.get(r.assigned_to) ?? 0) + 1);
  }
  return {
    decided,
    onTime,
    pct: decided ? Math.round((onTime / decided) * 100) : null,
    avgInReviewMs: decided ? inReviewMs / decided : null,
    lateByReviewer: [...lateBy.entries()].map(([assignedTo, late]) => ({ assignedTo, late })).sort((a, b) => b.late - a.late),
  };
}

// ───────────────────────────────────────────────────────────── formatting

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  const s = ms / 1000;
  if (s < 1) return `${Math.round(ms)} ms`;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  const m = s / 60;
  if (m < 60) return `${Math.round(m)} min`;
  const h = m / 60;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} h`;
  return `${(h / 24).toFixed(1)} days`;
}
