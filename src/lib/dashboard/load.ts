import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  autoVsHuman,
  countsByOutcome,
  openReviewCases,
  pendingAgeing,
  reviewDecisions,
  slaCompliance,
  runsOverTime,
  timeToDecision,
  topFailingChecks,
  workloadByReviewer,
  type FindingRec,
  type ReviewRec,
  type RunRec,
} from "./metrics";

const RUN_COLUMNS =
  "id, status, decision, trigger, created_at, started_at, finished_at, duration_ms, entered_review_at, due_at, sla_tier, assigned_to, submissions!inner(version, vendors!inner(id, legal_name, gstin, status, priority_score, is_strategic))";

type RawRun = Omit<RunRec, "vendor"> & { submissions: { vendors: RunRec["vendor"] } };
const flatten = (r: RawRun): RunRec => {
  const { submissions, ...rest } = r;
  return { ...rest, vendor: submissions.vendors };
};

/**
 * Loads everything the dashboards need through the signed-in user's client (RLS: staff only).
 * Window: runs created in the last `days` days (capped at 2,000 rows — plenty for a demo; a
 * production version would aggregate in SQL views).
 */
export async function loadDashboard(opts: { days?: number; chartDays?: number } = {}) {
  const days = opts.days ?? 30;
  const now = new Date();
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const supabase = await createClient();

  const { data: rawRuns, error } = await supabase.from("runs").select(RUN_COLUMNS).gte("created_at", since).order("created_at", { ascending: false }).limit(2000);
  if (error) throw new Error(`Could not load runs: ${error.message}`);
  const runs = (rawRuns as unknown as RawRun[]).map(flatten);
  const ids = runs.map((r) => r.id);

  const [reviewsRes, findingsRes, staffRes] = await Promise.all([
    ids.length ? supabase.from("reviews").select("run_id, decision, created_at").in("run_id", ids) : Promise.resolve({ data: [] }),
    ids.length ? supabase.from("findings").select("run_id, check_code, severity").in("run_id", ids).neq("severity", "info").limit(10000) : Promise.resolve({ data: [] }),
    supabase.from("profiles").select("id, full_name, email, role, is_out_of_office").in("role", ["requester", "reviewer", "admin"]),
  ]);
  const reviews = reviewDecisions((reviewsRes.data ?? []) as ReviewRec[]);
  const findings = (findingsRes.data ?? []) as FindingRec[];
  const staff = staffRes.data ?? [];
  const completed = runs.filter((r) => r.status === "completed").length;
  const openCases = openReviewCases(runs, reviews, now);

  return {
    now: now.toISOString(),
    days,
    runs,
    totals: { runs: runs.length, completed },
    overTime: runsOverTime(runs, reviews, now, opts.chartDays ?? 14),
    byOutcome: countsByOutcome(runs, reviews),
    lanes: autoVsHuman(runs),
    timeToDecision: timeToDecision(runs, reviews),
    topChecks: topFailingChecks(findings, completed),
    pending: pendingAgeing(runs, now),
    sla: slaCompliance(runs, reviews),
    openCases,
    workload: workloadByReviewer(openCases).map((w) => ({
      ...w,
      name: staff.find((s) => s.id === w.assignedTo)?.full_name ?? (w.assignedTo ? "Unknown" : "Unassigned"),
    })),
    staff,
  };
}

export type RunFilters = { status?: string; decision?: string; from?: string; to?: string; q?: string };

/** Run history with filters (status, decision, IST date range, vendor name / GSTIN). */
export async function loadRunHistory(f: RunFilters, limit = 100) {
  const supabase = await createClient();
  let q = supabase.from("runs").select(RUN_COLUMNS).order("created_at", { ascending: false }).limit(limit);
  if (f.status && ["queued", "running", "completed", "failed"].includes(f.status)) q = q.eq("status", f.status);
  if (f.decision && ["approved", "pending", "needs_review", "rejected"].includes(f.decision)) q = q.eq("decision", f.decision);
  // Dates are IST calendar days (Section 17: store UTC, display IST).
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) q = q.gte("created_at", new Date(`${f.from}T00:00:00+05:30`).toISOString());
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) q = q.lt("created_at", new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + 86_400_000).toISOString());
  const term = f.q?.trim().replace(/[%,()*\\]/g, " ").slice(0, 60);
  if (term) q = q.or(`legal_name.ilike.%${term}%,gstin.ilike.%${term.toUpperCase()}%`, { referencedTable: "submissions.vendors" });
  const { data, error } = await q;
  if (error) throw new Error(`Could not load runs: ${error.message}`);
  return (data as unknown as (RawRun & { submissions: { version: number; vendors: RunRec["vendor"] } })[]).map((r) => ({
    ...flatten(r),
    version: r.submissions.version,
  }));
}
