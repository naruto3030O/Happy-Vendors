/**
 * Trust-weighted priority (Section 12, Phase 7.5 weights). Pure, so every rule is unit-tested.
 *
 *  - Business need comes from an EMPLOYEE's invite (need-by date, yearly spend), never from what the
 *    vendor typed. Self-signup vendors get no business-need points.
 *  - Spend above the admin threshold counts only after an admin confirms it.
 *  - Strategic partner: GSTIN AND email domain must match the list; a brand name alone earns nothing
 *    (impersonation forces the score to 0 and stays a blocker elsewhere).
 *  - MSME: only a VERIFIED micro or small enterprise.
 *  - Priority changes queue ORDER only — every vendor gets exactly the same checks.
 * Every signal is listed with its points, including 0-point ones, so the reviewer sees why.
 */
import { DEFAULT_RULES } from "@/lib/config/defaults";

/** "2026-12-02" → "Wed 2 Dec" (IST), for the reasons people read. */
const humanDay = (iso: string) => new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).replace(",", "");

export type PriorityReason = { signal: string; points: number; detail: string };
export type PriorityResult = { score: number; tier: "tier1" | "high" | "standard"; isStrategic: boolean; reasons: PriorityReason[] };

type Weights = (typeof DEFAULT_RULES)["priority_weights"];

export type PriorityInput = {
  impersonation: boolean;
  invite: { neededBy: string; spend: number; spendStatus: "not_required" | "unverified" | "confirmed" | "rejected"; requestedBy?: string | null } | null;
  category: string | null;
  criticalCategories: readonly string[];
  /** Approved vendors already in this category (excluding this one). */
  approvedInCategory: number;
  partner: { legal_name: string; tier: string } | null;
  msme: { verified: boolean; class: string | null } | null;
  submittedAt: Date;
  now: Date;
  weights: Weights;
};

const DAY = 86_400_000;

/** Whole days from now until the end of the need-by day (IST). Past dates count as 0. */
export function daysUntil(neededBy: string, now: Date): number {
  const end = new Date(`${neededBy}T23:59:59+05:30`).getTime();
  return Math.max(0, Math.ceil((end - now.getTime()) / DAY) - 1);
}

const inr = (n: number) => (n >= 10_000_000 ? `₹${+(n / 10_000_000).toFixed(2)} Cr` : n >= 100_000 ? `₹${+(n / 100_000).toFixed(2)} L` : `₹${n.toLocaleString("en-IN")}`);

export function scorePriority(p: PriorityInput): PriorityResult {
  const w = p.weights;
  if (p.impersonation) {
    return { score: 0, tier: "standard", isStrategic: false, reasons: [{ signal: "Impersonation risk", points: 0, detail: "A protected brand name without a verified partner match: priority forced to 0." }] };
  }
  const reasons: PriorityReason[] = [];

  if (p.invite) {
    const days = daysUntil(p.invite.neededBy, p.now);
    const band = w.need_by.bands_days.find((b) => days <= b.within);
    reasons.push({ signal: "Needed by (invite)", points: Math.min(w.need_by.max, band?.points ?? 0), detail: `${humanDay(p.invite.neededBy)} — ${days === 0 ? "today or overdue" : `${days} day${days === 1 ? "" : "s"} away`}` });

    const spend = p.invite.spend;
    if (spend > 0) {
      const counts = p.invite.spendStatus === "not_required" || p.invite.spendStatus === "confirmed";
      const b = w.annual_spend.bands_inr.find((x) => x.below === null || spend < x.below)!;
      const status = { not_required: "requester-entered", confirmed: "confirmed by an admin", unverified: "unverified — waiting for an admin to confirm", rejected: "not confirmed by an admin" }[p.invite.spendStatus];
      reasons.push({ signal: "Expected yearly spend", points: counts ? Math.min(w.annual_spend.max, b.points) : 0, detail: `${inr(spend)} (${status})` });
    }
  } else {
    reasons.push({ signal: "Business need", points: 0, detail: "Self-signup: no employee invite, so no need-by or spend points." });
  }

  const cat = (p.category ?? "").trim();
  if (cat) {
    const critical = p.criticalCategories.some((c) => c.toLowerCase() === cat.toLowerCase());
    if (critical) reasons.push({ signal: "Critical category", points: w.critical_category, detail: cat });
    if (p.approvedInCategory === 0) reasons.push({ signal: "No approved vendor in category", points: w.no_approved_vendor_in_category, detail: `No approved supplier for "${cat}" yet.` });
  }

  if (p.partner) reasons.push({ signal: "Strategic partner", points: w.strategic_partner, detail: `${p.partner.legal_name} (${p.partner.tier}); GSTIN and email domain verified.` });

  if (p.msme) {
    const eligible = p.msme.verified && (p.msme.class === "micro" || p.msme.class === "small");
    if (p.msme.verified || p.msme.class) {
      reasons.push({
        signal: "MSME (Udyam)",
        points: eligible ? w.msme_micro_small : 0,
        detail: eligible ? `Verified ${p.msme.class} enterprise.` : p.msme.verified ? `Verified ${p.msme.class ?? "unknown"} enterprise — only micro and small earn points.` : "Udyam details not verified.",
      });
    }
  }

  const hours = Math.max(0, (p.now.getTime() - p.submittedAt.getTime()) / 3_600_000);
  const aging = Math.min(w.aging.max, Math.floor(hours) * w.aging.points_per_hour);
  if (aging > 0) reasons.push({ signal: "Waiting time", points: aging, detail: `${Math.floor(hours)} hour(s) waiting` });

  const score = Math.min(100, reasons.reduce((s, r) => s + r.points, 0));
  const tier = p.partner ? "tier1" : score >= w.high_tier_at_or_above ? "high" : "standard";
  return { score, tier, isStrategic: !!p.partner, reasons };
}
