/**
 * Stages 12–14: priority → decision → notify.
 */
import { sanitizeId, yearsInBusinessFromCin } from "@/lib/validators";
import { decide, type DecisionResult } from "../decision";
import type { Finding, PipelineContext, StageDef } from "../types";
import { emailDomain } from "./util";
import { loadPartners } from "./verify";

// ───────────────────────────────────────────────────────────── 12. priority

export type PriorityResult = {
  score: number;
  tier: "tier1" | "high" | "standard";
  isStrategic: boolean;
  reasons: { signal: string; points: number; detail: string }[];
};

/**
 * Trust-weighted priority (Section 12). Changes queue ORDER only — never which checks run.
 * Every point must come from a verified signal; a brand name alone is worth zero.
 */
export async function computePriority(ctx: PipelineContext): Promise<PriorityResult> {
  const w = ctx.rules.priority_weights;
  const reasons: PriorityResult["reasons"] = [];
  const f = ctx.form;
  const gstin = sanitizeId(f.gstin);

  if (ctx.findings.some((x) => x.check_code === "IMPERSONATION")) {
    return { score: 0, tier: "standard", isStrategic: false, reasons: [{ signal: "Impersonation risk", points: 0, detail: "Priority forced to 0." }] };
  }

  const partners = await loadPartners(ctx);
  const domain = emailDomain(f.contact_email);
  const partner = partners.find((p) => p.gstin === gstin && p.verified_domain.toLowerCase() === domain);
  if (partner) reasons.push({ signal: "Strategic partner", points: w.strategic_partner, detail: `${partner.legal_name} (${partner.tier}); GSTIN and email domain verified.` });

  const spend = f.expected_annual_spend_inr ?? 0;
  if (spend > 0) {
    const band = w.annual_spend.bands_inr.find((b) => b.below === null || spend < b.below)!;
    reasons.push({ signal: "Expected annual spend", points: Math.min(band.points, w.annual_spend.max), detail: `₹${spend.toLocaleString("en-IN")} (self-declared)` });
  }

  const now = ctx.now();
  let years = yearsInBusinessFromCin(f.cin_or_llpin, now);
  let yearsSource = "CIN";
  const reg = ctx.outputs.registry as { gst?: { status?: string; record?: { registration_date?: string | null } } } | undefined;
  if (years === undefined && reg?.gst?.record?.registration_date) {
    years = Math.max(0, now.getFullYear() - new Date(reg.gst.record.registration_date).getFullYear());
    yearsSource = "GST registration date";
  }
  if (years !== undefined) {
    reasons.push({ signal: "Years in business", points: Math.min(w.years_in_business.max, years * w.years_in_business.points_per_year), detail: `${years} year(s), from ${yearsSource}` });
  }

  const incomplete = ctx.findings.some((x) => ["MISSING_DOCUMENT", "MISSING_FIELD", "ILLEGIBLE_DOCUMENT", "WRONG_DOCUMENT_IN_SLOT", "UNKNOWN_DOCUMENT"].includes(x.check_code));
  if (!incomplete) reasons.push({ signal: "Complete submission", points: w.completeness, detail: "All required documents present and legible." });

  const submitted = ctx.submission.submitted_at ? new Date(ctx.submission.submitted_at) : now;
  const hours = Math.max(0, (now.getTime() - submitted.getTime()) / 3_600_000);
  const aging = Math.min(w.aging.max, Math.floor(hours) * w.aging.points_per_hour);
  if (aging > 0) reasons.push({ signal: "Waiting time", points: aging, detail: `${Math.floor(hours)} hour(s) waiting` });

  const score = Math.min(100, reasons.reduce((s, r) => s + r.points, 0));
  const tier = partner ? "tier1" : score >= 50 ? "high" : "standard";
  return { score, tier, isStrategic: !!partner, reasons };
}

export const priority: StageDef = {
  key: "priority",
  label: "Priority score",
  async run(ctx) {
    const p = await computePriority(ctx);
    await ctx.db
      .from("vendors")
      .update({ priority_score: p.score, priority_reasons: p.reasons, is_strategic: p.isStrategic })
      .eq("id", ctx.vendor.id);
    return {
      status: "passed",
      summary: `Priority ${p.score}/100 · ${p.tier === "tier1" ? "Tier 1 (strategic)" : p.tier === "high" ? "High" : "Standard"}. Order only — same checks for everyone.`,
      output: p,
    };
  },
};

// ───────────────────────────────────────────────────────────── 13. decision

/** Active reviewer with the fewest open cases (skip out-of-office; never the vendor's own account). */
async function pickReviewer(ctx: PipelineContext): Promise<{ id: string; full_name: string | null } | null> {
  const { data: staff } = await ctx.db
    .from("profiles")
    .select("id, full_name, role, is_out_of_office")
    .in("role", ["reviewer", "admin"])
    .eq("is_out_of_office", false);
  const candidates = (staff ?? []).filter((s) => s.id !== ctx.vendor.owner_profile_id);
  const pool = candidates.some((s) => s.role === "reviewer") ? candidates.filter((s) => s.role === "reviewer") : candidates;
  if (!pool.length) return null;
  const loads = await Promise.all(
    pool.map(async (s) => {
      const { count } = await ctx.db
        .from("runs")
        .select("id", { count: "exact", head: true })
        .eq("assigned_to", s.id)
        .eq("decision", "needs_review");
      return { s, open: count ?? 0 };
    }),
  );
  loads.sort((a, b) => a.open - b.open || String(a.s.full_name).localeCompare(String(b.s.full_name)));
  return { id: loads[0].s.id, full_name: loads[0].s.full_name };
}

export const decision: StageDef = {
  key: "decision",
  label: "Decision",
  async run(ctx) {
    const d: DecisionResult = decide(ctx.findings, ctx.settings.autonomy_level);
    const p = ctx.outputs.priority as PriorityResult | undefined;
    const tier = p?.tier ?? "standard";
    const now = ctx.now();
    const runUpdate: Record<string, unknown> = { decision: d.runDecision };
    let assignee: { id: string; full_name: string | null } | null = null;
    let dueAt: Date | null = null;

    if (d.needsHuman) {
      assignee = await pickReviewer(ctx);
      dueAt = new Date(now.getTime() + ctx.settings.sla_hours[tier] * 3_600_000);
      Object.assign(runUpdate, {
        entered_review_at: now.toISOString(),
        due_at: dueAt.toISOString(),
        sla_tier: tier,
        assigned_to: assignee?.id ?? null,
      });
    }
    await ctx.db.from("runs").update(runUpdate).eq("id", ctx.runId);
    await ctx.db.from("vendors").update({ status: d.vendorStatus }).eq("id", ctx.vendor.id);

    const label: Record<string, string> = {
      approve: "AI recommends APPROVE",
      reject: "AI recommends REJECT (human must confirm)",
      request_info: "Sent back to vendor (PENDING)",
      review: "Needs human review",
    };
    return {
      status: d.recommendation === "approve" ? "passed" : d.recommendation === "reject" ? "failed" : "warning",
      summary: `${label[d.recommendation]}${d.needsHuman ? ` · assigned to ${assignee?.full_name ?? "unassigned"}, due ${istTime(dueAt!)}` : ""}.`,
      output: {
        runDecision: d.runDecision,
        vendorStatus: d.vendorStatus,
        recommendation: d.recommendation,
        needsHuman: d.needsHuman,
        counts: d.counts,
        reasons: d.reasons,
        autonomy: ctx.settings.autonomy_level,
        assignedTo: assignee,
        dueAt: dueAt?.toISOString() ?? null,
        slaTier: d.needsHuman ? tier : null,
      },
    };
  },
};

export function istTime(d: Date) {
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) + " IST";
}

// ───────────────────────────────────────────────────────────── 14. notify

export type VendorMessage = { subject: string; body: string; items: { check_code: string; field: string | null; slot: string | null; message: string }[] };

/** Vendor message assembled ONLY from finding templates (Section 10). */
export function composeVendorMessage(findings: Finding[], dec: { vendorStatus: string; dueAt: string | null }, vendorName: string): VendorMessage {
  const name = vendorName || "there";
  if (dec.vendorStatus === "pending") {
    // One item per thing to fix: the same message twice, or two findings on the same field/slot
    // (e.g. a cheque-bank and an IFSC mismatch), become one item with one "Fix" button.
    const seen = new Set<string>();
    const target = (f: Finding) => f.evidence?.slot ?? f.field ?? null;
    const byTarget = new Map<string, Finding>();
    for (const f of findings) {
      if (f.severity !== "fixable" || !f.vendor_message) continue;
      const t = target(f);
      const prev = t ? byTarget.get(t) : undefined;
      // Prefer the more specific explanation when two findings point at the same thing.
      if (t && (!prev || SPECIFICITY.indexOf(f.check_code) > SPECIFICITY.indexOf(prev.check_code))) byTarget.set(t, f);
    }
    const items = findings
      .filter((f) => f.severity === "fixable" && f.vendor_message)
      .filter((f) => {
        const t = target(f);
        return !t || byTarget.get(t) === f;
      })
      .filter((f) => (seen.has(f.vendor_message) ? false : (seen.add(f.vendor_message), true)))
      .map((f) => ({ check_code: f.check_code, field: f.field ?? null, slot: f.evidence?.slot ?? (f.check_code === "MISSING_DOCUMENT" ? f.field ?? null : null), message: f.vendor_message }));
    return {
      subject: `Action needed: ${items.length} item${items.length === 1 ? "" : "s"} to fix on your application`,
      body: `Hi ${name}, thanks for applying. We checked your details and need you to fix the following before we can continue:\n\n${items.map((i, n) => `${n + 1}. ${i.message}`).join("\n")}\n\nOpen your application and use the "Fix" button next to each item. Everything else is saved — you only need to change these.`,
      items,
    };
  }
  if (dec.vendorStatus === "approved") {
    return { subject: "You're approved", body: `Hi ${name}, good news — your vendor application has been approved.`, items: [] };
  }
  if (dec.vendorStatus === "rejected") {
    // Only ever reached after a human confirms (Section 7).
    return { subject: "Update on your application", body: `Hi ${name}, we couldn't verify your details. Our team will contact you.`, items: [] };
  }
  const due = dec.dueAt ? ` — expected by ${istTime(new Date(dec.dueAt))}` : "";
  return {
    subject: "We're reviewing your application",
    // Same wording whatever the reason (clean, borderline or blocker) — reveals nothing about the checks.
    body: `Hi ${name}, thanks — we've received your documents and your application is now with our team for review${due}. We'll let you know as soon as there's an update.`,
    items: [],
  };
}

/** When two fixable findings point at the same field, the later code in this list explains it better. */
const SPECIFICITY = ["FORMAT_INVALID", "IFSC_VS_CHEQUE", "CHEQUE_BANK_VS_IFSC"];

export const notify: StageDef = {
  key: "notify",
  label: "Notify vendor",
  async run(ctx) {
    const dec = ctx.outputs.decision as { vendorStatus: string; dueAt: string | null } | undefined;
    if (!dec) return { status: "skipped", summary: "No decision to communicate.", findings: [] };
    const msg = composeVendorMessage(ctx.findings, dec, String(ctx.form.contact_name ?? ctx.form.legal_name ?? ""));
    const now = ctx.now().toISOString();
    const base = { vendor_id: ctx.vendor.id, run_id: ctx.runId, subject: msg.subject, body: msg.body, items: msg.items };
    const { error } = await ctx.db.from("messages").insert([
      { ...base, channel: "portal", sent_at: now, delivery_status: "delivered" },
      // Email sending (Resend) arrives in Phase 6; the message is recorded and visible in the portal now.
      { ...base, channel: "email", sent_at: null, delivery_status: "not_sent: email provider not configured yet" },
    ]);
    if (error) throw new Error(`Could not store vendor message: ${error.message}`);
    return {
      status: "passed",
      summary: `Portal message stored: "${msg.subject}"${msg.items.length ? ` (${msg.items.length} fix item${msg.items.length === 1 ? "" : "s"})` : ""}. Email: not configured yet.`,
      output: msg,
    };
  },
};
