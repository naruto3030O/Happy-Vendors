/**
 * Decision engine (CLAUDE.md Sections 7 and 10). Pure function — the ONLY place a decision is made.
 *
 *   any blocker            → recommend REJECT, but a human confirms first (no false fraud accusation)
 *   else any fixable       → PENDING: vendor gets a fix list
 *   else any review        → NEEDS REVIEW
 *   else (info / nothing)  → APPROVED in auto_clean; NEEDS REVIEW + "AI recommends approve" in assist
 *
 * `runDecision` is what `runs.decision` stores. Vendors can read their own run row, so a blocker
 * is stored as needs_review (recommendation "reject" lives in staff-only stage output) until a
 * human confirms — the vendor is never told "rejected" by the machine alone.
 */
import { SEVERITY_RANK, type Finding, type Severity } from "./types";

export type Recommendation = "approve" | "reject" | "request_info" | "review";
export type RunDecision = "approved" | "pending" | "rejected" | "needs_review";
export type VendorStatus = "approved" | "pending" | "needs_review" | "rejected";

export type DecisionResult = {
  runDecision: RunDecision;
  vendorStatus: VendorStatus;
  recommendation: Recommendation;
  needsHuman: boolean;
  highestSeverity: Severity | null;
  counts: Record<Severity, number>;
  /** Plain-English reasons for the reviewer / non-technical buyer. */
  reasons: string[];
};

export function decide(findings: Finding[], autonomy: "assist" | "auto_clean"): DecisionResult {
  const counts: Record<Severity, number> = { info: 0, fixable: 0, review: 0, blocker: 0 };
  for (const f of findings) counts[f.severity]++;
  const highest = findings.reduce<Severity | null>(
    (h, f) => (h === null || SEVERITY_RANK[f.severity] > SEVERITY_RANK[h] ? f.severity : h),
    null,
  );
  const codes = (s: Severity) => [...new Set(findings.filter((f) => f.severity === s).map((f) => f.check_code))].join(", ");

  if (counts.blocker > 0) {
    return {
      runDecision: "needs_review",
      vendorStatus: "needs_review",
      recommendation: "reject",
      needsHuman: true,
      highestSeverity: highest,
      counts,
      reasons: [`${counts.blocker} blocker finding(s): ${codes("blocker")}. A reviewer must confirm the rejection before the vendor is told.`],
    };
  }
  if (counts.fixable > 0) {
    return {
      runDecision: "pending",
      vendorStatus: "pending",
      recommendation: "request_info",
      needsHuman: false,
      highestSeverity: highest,
      counts,
      reasons: [`${counts.fixable} item(s) the vendor can fix: ${codes("fixable")}. Sent back with a fix list.`],
    };
  }
  if (counts.review > 0) {
    return {
      runDecision: "needs_review",
      vendorStatus: "needs_review",
      recommendation: "review",
      needsHuman: true,
      highestSeverity: highest,
      counts,
      reasons: [`${counts.review} finding(s) need a human look: ${codes("review")}.`],
    };
  }
  if (autonomy === "auto_clean") {
    return {
      runDecision: "approved",
      vendorStatus: "approved",
      recommendation: "approve",
      needsHuman: false,
      highestSeverity: highest,
      counts,
      reasons: ["All checks passed; autonomy is auto_clean, so the vendor is approved automatically."],
    };
  }
  return {
    runDecision: "needs_review",
    vendorStatus: "needs_review",
    recommendation: "approve",
    needsHuman: true,
    highestSeverity: highest,
    counts,
    reasons: ["All checks passed. AI recommends approve; autonomy is assist, so a reviewer confirms."],
  };
}
