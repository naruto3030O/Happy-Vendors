import { describe, expect, it } from "vitest";
import {
  ageBucket,
  autoVsHuman,
  countsByOutcome,
  formatDuration,
  istDay,
  openReviewCases,
  OUTCOME_LABEL,
  outcomeOf,
  pendingAgeing,
  reviewDecisions,
  runsOverTime,
  slaState,
  tierOf,
  timeToDecision,
  topFailingChecks,
  withOutcomes,
  workloadByReviewer,
  type RunRec,
} from "../metrics";

const NOW = new Date("2026-11-28T12:00:00Z"); // 17:30 IST
const H = 3_600_000;
const iso = (msAgo: number) => new Date(NOW.getTime() - msAgo).toISOString();

let n = 0;
function run(p: Omit<Partial<RunRec>, "vendor"> & { vendor?: Partial<RunRec["vendor"]> } = {}): RunRec {
  n++;
  const { vendor, ...rest } = p;
  return {
    id: `r${n}`,
    status: "completed",
    decision: "pending",
    trigger: "submit",
    created_at: iso(2 * H),
    started_at: iso(2 * H),
    finished_at: iso(2 * H - 20_000),
    duration_ms: 20_000,
    entered_review_at: null,
    due_at: null,
    sla_tier: null,
    assigned_to: null,
    ...rest,
    vendor: { id: `v${n}`, legal_name: `Vendor ${n}`, gstin: null, status: "pending", priority_score: 30, is_strategic: false, ...vendor },
  };
}

describe("outcomes", () => {
  it("a human review decision overrides the engine; queued/running are in progress", () => {
    const r = run({ decision: "needs_review", entered_review_at: iso(H) });
    expect(outcomeOf(r)).toBe("needs_review");
    expect(outcomeOf(r, { run_id: r.id, decision: "approved", created_at: iso(0) })).toBe("approved");
    expect(outcomeOf(run({ status: "running", decision: null }))).toBe("in_progress");
    expect(outcomeOf(run({ status: "failed", decision: null }))).toBe("failed");
  });

  it("reviewDecisions keeps the earliest review that carries a decision", () => {
    const m = reviewDecisions([
      { run_id: "a", decision: null, created_at: iso(3 * H) }, // checklist-only save
      { run_id: "a", decision: "rejected", created_at: iso(2 * H) },
      { run_id: "a", decision: "approved", created_at: iso(1 * H) },
    ]);
    expect(m.get("a")?.decision).toBe("rejected");
  });

  it("tier from SLA tier, else strategic flag, else priority score", () => {
    expect(tierOf(run({ sla_tier: "high" }))).toBe("high");
    expect(tierOf(run({ vendor: { is_strategic: true } }))).toBe("tier1");
    expect(tierOf(run({ vendor: { priority_score: 55 } }))).toBe("high");
    expect(tierOf(run({ vendor: { priority_score: 37 } }))).toBe("standard");
  });
});

describe("runs over time (IST days)", () => {
  it("buckets by IST calendar day and fills empty days", () => {
    expect(istDay("2026-11-27T19:00:00Z")).toBe("2026-11-28"); // 00:30 IST next day
    const runs = [run({ created_at: iso(H) }), run({ created_at: iso(H), decision: "needs_review", entered_review_at: iso(H) }), run({ created_at: iso(30 * H) })];
    const days = runsOverTime(runs, new Map(), NOW, 7);
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toMatchObject({ day: "2026-11-28", total: 2 });
    expect(days.at(-1)!.counts.pending).toBe(1);
    expect(days.at(-1)!.counts.needs_review).toBe(1);
    expect(days.at(-2)!.total).toBe(1);
    expect(days[0].total).toBe(0);
  });

  it("drops runs outside the window", () => {
    expect(runsOverTime([run({ created_at: iso(40 * 24 * H) })], new Map(), NOW, 14).every((d) => d.total === 0)).toBe(true);
  });
});

describe("counts, auto vs human", () => {
  it("counts by outcome and splits completed runs into auto/human lanes", () => {
    const runs = [
      run(),
      run({ decision: "needs_review", entered_review_at: iso(H) }),
      run({ decision: "approved" }),
      run({ status: "running", decision: null }),
    ];
    expect(countsByOutcome(runs, new Map())).toMatchObject({ pending: 1, needs_review: 1, approved: 1, in_progress: 1, rejected: 0 });
    expect(autoVsHuman(runs)).toEqual({ auto: 2, human: 1, total: 3 });
  });
});

describe("time to decision", () => {
  it("auto runs use the run's own duration; human runs wait for the review; open human runs are excluded", () => {
    const auto = run({ started_at: iso(10 * H), finished_at: iso(10 * H - 30_000) }); // 30 s
    const humanDone = run({ started_at: iso(10 * H), finished_at: iso(10 * H - 20_000), entered_review_at: iso(10 * H - 20_000), decision: "needs_review", sla_tier: "tier1" });
    const humanOpen = run({ entered_review_at: iso(H), decision: "needs_review" });
    const reviews = reviewDecisions([{ run_id: humanDone.id, decision: "approved", created_at: iso(6 * H) }]); // 4 h later
    const t = timeToDecision([auto, humanDone, humanOpen], reviews);
    expect(t.auto).toEqual({ avgMs: 30_000, n: 1 });
    expect(t.human).toEqual({ avgMs: 4 * H, n: 1 });
    expect(t.overall.n).toBe(2);
    expect(t.overall.avgMs).toBe(Math.round((30_000 + 4 * H) / 2));
    expect(t.awaitingHuman).toBe(1);
    expect(t.byTier.tier1).toEqual({ avgMs: 4 * H, n: 1 });
    expect(t.byTier.standard).toEqual({ avgMs: 30_000, n: 1 });
    expect(t.byTier.high).toEqual({ avgMs: null, n: 0 });
  });
});

describe("top failing checks", () => {
  it("counts distinct runs per non-info check, highest severity wins", () => {
    const top = topFailingChecks(
      [
        { run_id: "a", check_code: "ILLEGIBLE_DOCUMENT", severity: "fixable" },
        { run_id: "a", check_code: "ILLEGIBLE_DOCUMENT", severity: "fixable" }, // same run counted once
        { run_id: "b", check_code: "ILLEGIBLE_DOCUMENT", severity: "fixable" },
        { run_id: "b", check_code: "PAN_GSTIN_MISMATCH", severity: "blocker" },
        { run_id: "c", check_code: "AUTO_ROTATED", severity: "info" }, // ignored
      ],
      4,
    );
    expect(top).toEqual([
      { check_code: "ILLEGIBLE_DOCUMENT", severity: "fixable", runs: 2, share: 0.5 },
      { check_code: "PAN_GSTIN_MISMATCH", severity: "blocker", runs: 1, share: 0.25 },
    ]);
  });
});

describe("pending ageing", () => {
  it("uses the latest run per vendor and buckets the wait", () => {
    const old = run({ vendor: { id: "vx", status: "pending" }, created_at: iso(5 * 24 * H), finished_at: iso(5 * 24 * H) });
    const newer = run({ vendor: { id: "vx", status: "pending" }, created_at: iso(2 * 24 * H), finished_at: iso(2 * 24 * H) });
    const other = run({ vendor: { id: "vy", status: "needs_review" } });
    const p = pendingAgeing([old, newer, other], NOW);
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ vendorId: "vx", runId: newer.id, bucket: "1–3 days" });
    expect(p.buckets["1–3 days"]).toBe(1);
  });

  it("bucket edges", () => {
    expect(ageBucket(23 * H)).toBe("< 1 day");
    expect(ageBucket(24 * H)).toBe("1–3 days");
    expect(ageBucket(7 * 24 * H)).toBe("7–14 days");
    expect(ageBucket(14 * 24 * H)).toBe("14+ days");
  });
});

describe("review queue & SLA", () => {
  it("SLA state: breached, due soon (<20% left), on track", () => {
    expect(slaState(iso(10 * H), iso(-38 * H), NOW)).toBe("on_track"); // 48 h window, 38 h left
    expect(slaState(iso(40 * H), iso(-8 * H), NOW)).toBe("due_soon"); // 8 of 48 h left
    expect(slaState(iso(50 * H), iso(2 * H), NOW)).toBe("breached");
    expect(slaState(null, null, NOW)).toBe("no_deadline");
  });

  it("open cases: latest human-lane run without a review, most urgent first; workload per reviewer", () => {
    const a = run({ vendor: { status: "needs_review" }, entered_review_at: iso(40 * H), due_at: iso(-8 * H), decision: "needs_review", assigned_to: "priya" });
    const b = run({ vendor: { status: "needs_review" }, entered_review_at: iso(50 * H), due_at: iso(2 * H), decision: "needs_review", assigned_to: "priya" });
    const reviewed = run({ vendor: { status: "needs_review" }, entered_review_at: iso(H), decision: "needs_review" });
    const cases = openReviewCases([a, b, reviewed], reviewDecisions([{ run_id: reviewed.id, decision: "approved", created_at: iso(0) }]), NOW);
    expect(cases.map((c) => c.runId)).toEqual([b.id, a.id]);
    expect(cases[0].sla).toBe("breached");
    expect(workloadByReviewer(cases)).toEqual([{ assignedTo: "priya", open: 2, breached: 1 }]);
  });
});

describe("formatDuration", () => {
  it("is human-friendly", () => {
    expect(formatDuration(450)).toBe("450 ms");
    expect(formatDuration(20_100)).toBe("20 s");
    expect(formatDuration(8_400)).toBe("8.4 s");
    expect(formatDuration(5 * 60_000)).toBe("5 min");
    expect(formatDuration(4 * H)).toBe("4.0 h");
    expect(formatDuration(72 * H)).toBe("3.0 days");
    expect(formatDuration(null)).toBe("—");
  });
});

describe("SLA compliance (Section 7.1)", () => {
  it("on-time share, late decisions per reviewer and average time in human review", async () => {
    const { slaCompliance } = await import("../metrics");
    const run = (id: string, entered: string, due: string, who: string) =>
      ({ id, status: "completed", decision: "needs_review", trigger: "submit", created_at: entered, started_at: entered, finished_at: entered, duration_ms: 1, entered_review_at: entered, due_at: due, sla_tier: "standard", assigned_to: who, vendor: { id, legal_name: id, gstin: "", status: "approved", priority_score: 0, is_strategic: false } }) as never;
    const runs = [run("a", "2026-11-28T00:00:00Z", "2026-11-28T10:00:00Z", "priya"), run("b", "2026-11-28T00:00:00Z", "2026-11-28T10:00:00Z", "priya"), run("c", "2026-11-28T00:00:00Z", "2026-11-28T10:00:00Z", "ravi")];
    const reviews = new Map([
      ["a", { run_id: "a", decision: "approved" as const, created_at: "2026-11-28T02:00:00Z" }],
      ["b", { run_id: "b", decision: "rejected" as const, created_at: "2026-11-28T12:00:00Z" }],
    ]);
    const s = slaCompliance(runs, reviews);
    expect([s.decided, s.onTime, s.pct]).toEqual([2, 1, 50]);
    expect(s.avgInReviewMs).toBe(7 * 3_600_000);
    expect(s.lateByReviewer).toEqual([{ assignedTo: "priya", late: 1 }]);
  });
});

describe("each run shows its own outcome (QA 3)", () => {
  it("Mehta v1 was sent back for fixes even though the application is approved now", () => {
    const v1 = run({ id: "mehta-v1", decision: "pending", vendor: { id: "mehta", status: "approved" } });
    const v2 = run({ id: "mehta-v2", decision: "needs_review", entered_review_at: iso(H), vendor: { id: "mehta", status: "approved" } });
    const reviews = reviewDecisions([{ run_id: "mehta-v2", decision: "approved", created_at: iso(H / 2) }]);
    const [a, b] = withOutcomes([v1, v2], reviews);
    expect(OUTCOME_LABEL[a.outcome]).toBe("Sent back for fixes");
    expect(OUTCOME_LABEL[b.outcome]).toBe("Approved");
    // The application's current status stays separate (the table's second line).
    expect(a.vendor.status).toBe("approved");
  });

  it("dashboard totals count exactly what run history shows", () => {
    const runs = [
      run({ decision: "pending" }),
      run({ decision: "needs_review", entered_review_at: iso(H) }),
      run({ id: "x", decision: "needs_review", entered_review_at: iso(H) }),
      run({ status: "running", decision: null }),
      run({ status: "failed", decision: null }),
    ];
    const reviews = reviewDecisions([{ run_id: "x", decision: "rejected", created_at: iso(1000) }]);
    const shown = withOutcomes(runs, reviews).map((r) => r.outcome);
    const totals = countsByOutcome(runs, reviews);
    for (const o of Object.keys(totals) as (keyof typeof totals)[]) expect(totals[o]).toBe(shown.filter((x) => x === o).length);
    expect(shown).toEqual(["pending", "needs_review", "rejected", "in_progress", "failed"]);
  });
});
