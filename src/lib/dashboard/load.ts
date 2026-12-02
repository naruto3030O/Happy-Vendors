import "server-only";

import { createClient } from "@/lib/supabase/server";
import { sanitizeId } from "@/lib/validators";
import {
  autoVsHuman,
  countsByOutcome,
  openReviewCases,
  pendingAgeing,
  reviewDecisions,
  slaCompliance,
  withOutcomes,
  type Outcome,
  runsOverTime,
  timeToDecision,
  topFailingChecks,
  workloadByReviewer,
  type FindingRec,
  type ReviewRec,
  type RunRec,
} from "./metrics";

const RUN_COLUMNS =
  "id, status, decision, trigger, created_at, started_at, finished_at, duration_ms, entered_review_at, due_at, sla_tier, assigned_to, submissions!inner(version, sub_name:form_data->>legal_name, sub_gstin:form_data->>gstin, vendors!inner(id, legal_name, gstin, status, priority_score, is_strategic))";

type RawRun = Omit<RunRec, "vendor"> & { submissions: { sub_name?: string | null; sub_gstin?: string | null; vendors: RunRec["vendor"] } };
/** Each run shows the name and GSTIN of its OWN submission (an earlier version may differ from the latest). */
const flatten = (r: RawRun): RunRec => {
  const { submissions, ...rest } = r;
  const v = submissions.vendors;
  return { ...rest, vendor: { ...v, legal_name: submissions.sub_name || v.legal_name, gstin: submissions.sub_gstin ? sanitizeId(submissions.sub_gstin) : v.gstin } };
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
    runs: withOutcomes(runs, reviews),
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

export type RunFilters = { status?: string; outcome?: string; from?: string; to?: string; q?: string };
const OUTCOME_KEYS: Outcome[] = ["approved", "pending", "needs_review", "rejected", "in_progress", "failed"];

/**
 * Run history with filters (run state, the run's own outcome, IST date range, vendor name / GSTIN).
 * Each run carries its own outcome (outcomeOf: a reviewer's decision on that run, else what the
 * checks decided), the same definition the dashboard totals use.
 */
export async function loadRunHistory(f: RunFilters, limit = 100) {
  const supabase = await createClient();
  const outcome = OUTCOME_KEYS.find((o) => o === f.outcome);
  let q = supabase.from("runs").select(RUN_COLUMNS).order("created_at", { ascending: false }).limit(outcome ? limit * 5 : limit);
  if (f.status && ["queued", "running", "completed", "failed"].includes(f.status)) q = q.eq("status", f.status);
  // Dates are IST calendar days (Section 17: store UTC, display IST).
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) q = q.gte("created_at", new Date(`${f.from}T00:00:00+05:30`).toISOString());
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) q = q.lt("created_at", new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + 86_400_000).toISOString());
  const term = f.q?.trim().replace(/[%,()*\\]/g, " ").slice(0, 60);
  if (term) q = q.or(`legal_name.ilike.%${term}%,gstin.ilike.%${term.toUpperCase()}%`, { referencedTable: "submissions.vendors" });
  const { data, error } = await q;
  if (error) throw new Error(`Could not load runs: ${error.message}`);
  const runs = (data as unknown as (RawRun & { submissions: { version: number; vendors: RunRec["vendor"] } })[]).map((r) => ({
    ...flatten(r),
    version: r.submissions.version,
  }));
  const ids = runs.map((r) => r.id);
  const { data: rev } = ids.length ? await supabase.from("reviews").select("run_id, decision, created_at").in("run_id", ids) : { data: [] };
  const all = withOutcomes(runs, reviewDecisions((rev ?? []) as ReviewRec[]));
  return (outcome ? all.filter((r) => r.outcome === outcome) : all).slice(0, limit);
}
