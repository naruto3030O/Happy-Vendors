/**
 * Stages 12–14: priority → decision → notify.
 */
import { fixRoute, fixTargetId } from "../fix-route";
import { sanitizeId } from "@/lib/validators";
import { scorePriority, type PriorityInput, type PriorityResult } from "../priority";
import { decide, type DecisionResult } from "../decision";
import { deliverVendorMessage } from "@/lib/email/vendor-message";
import { pickReviewer } from "@/lib/review/assign";
import { istDeadline, notifyStaff } from "@/lib/review/notify";
import type { Finding, PipelineContext, StageDef } from "../types";
import { emailDomain } from "./util";
import { loadPartners } from "./verify";

// ───────────────────────────────────────────────────────────── 12. priority

export type { PriorityResult } from "../priority";

/**
 * Trust-weighted priority (Section 12, Phase 7.5): gathers the verified inputs, then the pure
 * scorePriority() decides. Changes queue ORDER only — never which checks run.
 */
export async function computePriority(ctx: PipelineContext): Promise<PriorityResult> {
  const f = ctx.form;
  const gstin = sanitizeId(f.gstin);
  const partners = await loadPartners(ctx);
  const domain = emailDomain(f.contact_email);
  const partner = partners.find((p) => p.gstin === gstin && p.verified_domain.toLowerCase() === domain) ?? null;

  const inviteId = ctx.vendor.invite_id as string | null | undefined;
  const { data: invite } = inviteId
    ? await ctx.db.from("vendor_invites").select("needed_by, expected_annual_spend_inr, spend_status, category, requested_by").eq("id", inviteId).maybeSingle()
    : { data: null };
  const category = (invite?.category as string | undefined) ?? f.category ?? null;
  let approvedInCategory = 0;
  if (category) {
    const { data: approved } = await ctx.db.from("vendors").select("id, category").eq("status", "approved");
    approvedInCategory = (approved ?? []).filter((v) => v.id !== ctx.vendor.id && String(v.category ?? "").trim().toLowerCase() === category.trim().toLowerCase()).length;
  }
  const msme = (ctx.outputs.cross_document as { msme?: { verified: boolean; class: string | null } } | undefined)?.msme ?? null;

  return scorePriority({
    impersonation: ctx.findings.some((x) => x.check_code === "IMPERSONATION"),
    invite: invite
      ? { neededBy: String(invite.needed_by), spend: Number(invite.expected_annual_spend_inr ?? 0), spendStatus: invite.spend_status, requestedBy: invite.requested_by }
      : null,
    category,
    criticalCategories: (ctx.rules.critical_categories as readonly string[] | undefined) ?? [],
    approvedInCategory,
    partner: partner ? { legal_name: partner.legal_name, tier: partner.tier } : null,
    msme,
    submittedAt: ctx.submission.submitted_at ? new Date(ctx.submission.submitted_at) : ctx.now(),
    now: ctx.now(),
    weights: ctx.rules.priority_weights as PriorityInput["weights"],
  });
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
      // Least-loaded active reviewer by OPEN cases; never the vendor's own account (Section 7.1, 13).
      const inviteId = ctx.vendor.invite_id as string | null | undefined;
      const inviter = inviteId ? ((await ctx.db.from("vendor_invites").select("requested_by").eq("id", inviteId).maybeSingle()).data?.requested_by as string | undefined) : undefined;
      // Never the vendor's own account, nor the employee who invited them (separation of duties).
      assignee = await pickReviewer(ctx.db, { exclude: [ctx.vendor.owner_profile_id, ...(inviter ? [inviter] : [])] });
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
    if (assignee) {
      const name = String(ctx.vendor.legal_name ?? ctx.form.legal_name ?? "A vendor");
      await notifyStaff(
        ctx.db,
        {
          recipientId: assignee.id,
          runId: ctx.runId,
          type: "assigned",
          title: `Action required: ${name} needs your review — due by ${istDeadline(dueAt!.toISOString())}`,
          body: `${name} is waiting for your review (${d.recommendation === "reject" ? "AI recommends reject — your confirmation is needed before the vendor is told" : d.recommendation === "approve" ? "AI recommends approve" : "needs a human decision"}). Due by ${istDeadline(dueAt!.toISOString())}.`,
          link: `/reviewer/cases/${ctx.runId}`,
        },
        now,
      );
    }

    const label: Record<string, string> = {
      approve: "AI recommends approval",
      reject: "AI recommends rejection (a person must confirm)",
      request_info: "Sent back to the vendor for fixes",
      review: "Needs a reviewer",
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
    const target = (f: Finding) => {
      const p = fixRoute({ check_code: f.check_code, field: f.field, slot: f.evidence?.slot }).primary;
      return p ? fixTargetId(p) : null;
    };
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
    // Portal copy first (always visible), then the email; an email failure never fails the run.
    const { email } = await deliverVendorMessage(ctx.db, { vendorId: ctx.vendor.id, runId: ctx.runId, msg, now: ctx.now() });
    const emailText = email.status === "sent" ? `emailed to ${email.to}` : `email ${email.status} (${email.detail})`;
    return {
      status: email.status === "failed" ? "warning" : "passed",
      summary: `Portal message stored: "${msg.subject}"${msg.items.length ? ` (${msg.items.length} fix item${msg.items.length === 1 ? "" : "s"})` : ""}; ${emailText}.`,
      output: { ...msg, email },
    };
  },
};
