/**
 * Vendor invites (Phase 7.5): an employee (requester) records the business need and sends the vendor
 * a one-time link. The vendor's application inherits company name, contact email, category and
 * expected spend; the need-by date and the spend drive priority (Section 12). Self-signup still works.
 *
 * Guardrails: a need-by sooner than the admin's urgent window needs a written justification; spend
 * above the admin threshold (default ₹50 L) is "unverified" — worth no points — until an admin
 * confirms it. Every invite action is audited. Links are stored only as SHA-256 hashes.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { sendEmail, type EmailResult } from "@/lib/email/send";
import { linkBase } from "@/lib/site-url";
import type { Db, Rules } from "@/lib/pipeline/types";
import { daysUntil } from "@/lib/pipeline/priority";
import { ensureDraft, applicationState, DraftError } from "@/lib/vendor/draft";

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

export class InviteError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "InviteError";
  }
}

export const InviteSchema = z.object({
  company_name: z.string().trim().min(3, "Enter the vendor's company name.").max(200),
  contact_email: z.email("Enter the vendor contact's email address.").transform((s) => s.trim().toLowerCase()),
  needed_by: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date you need this vendor by."),
  category: z.string().trim().min(2, "Choose what they will supply.").max(80),
  expected_annual_spend_inr: z.coerce.number().int().min(0, "Spend can't be negative.").max(10_000_000_000),
  reason: z.string().trim().min(10, "Explain in a sentence why the business needs this vendor.").max(1000),
  urgent_justification: z.string().trim().max(1000).optional().default(""),
});
export type InviteInput = z.input<typeof InviteSchema>;

type InviteRules = (typeof DEFAULT_RULES)["invites"];
const inviteRules = (rules: Rules) => ({ ...DEFAULT_RULES.invites, ...((rules.invites as Partial<InviteRules> | undefined) ?? {}) });

export async function inviteLink(token: string) {
  return `${await linkBase()}/invite/${token}`;
}

async function audit(db: Db, actorId: string | null, role: string, action: string, inviteId: string, after: unknown, before: unknown = null) {
  await db.from("audit_log").insert({ actor_id: actorId, actor_role: role, action, entity: "vendor_invite", entity_id: inviteId, before, after });
}

async function sendInviteEmail(db: Db, invite: { id: string; company_name: string; contact_email: string }, requesterName: string, link: string): Promise<EmailResult> {
  return sendEmail({
    to: invite.contact_email,
    subject: `${requesterName} invited ${invite.company_name} to become a Happy Vendors supplier`,
    text: `Hello,\n\n${requesterName} would like ${invite.company_name} to become a supplier. Start your application here (the link works once):\n${link}\n\nYou'll need your GST certificate, PAN card, a cancelled cheque and (for companies) your certificate of incorporation.`,
    html: `<p>Hello,</p><p>${requesterName} would like <strong>${invite.company_name.replace(/</g, "&lt;")}</strong> to become a supplier.</p><p><a href="${link}">Start your application</a> (the link works once).</p><p>You'll need your GST certificate, PAN card, a cancelled cheque and (for companies) your certificate of incorporation.</p>`,
    idempotencyKey: `vendor-invite-${invite.id}-${hashToken(link).slice(0, 12)}`,
  });
}

/** Requester → "Invite vendor". Returns the link (shown on screen in demo mode) and what happened to the email. */
export async function createVendorInvite(
  db: Db,
  actor: { id: string; role: string; name: string },
  rules: Rules,
  input: InviteInput,
  now = new Date(),
): Promise<{ id: string; link: string; email: EmailResult; spendStatus: string; urgent: boolean }> {
  if (!["requester", "admin"].includes(actor.role)) throw new InviteError("Only requesters can invite vendors.");
  const parsed = InviteSchema.safeParse(input);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new InviteError(i.message, String(i.path[0] ?? ""));
  }
  const v = parsed.data;
  const r = inviteRules(rules);
  const today = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  if (v.needed_by < today) throw new InviteError("The need-by date is in the past.", "needed_by");
  const days = daysUntil(v.needed_by, now);
  const urgent = days < r.urgent_within_days;
  if (urgent && v.urgent_justification.length < 10) {
    throw new InviteError(`Needed in under ${r.urgent_within_days} days: write why it's urgent (this jumps the queue, so it's audited).`, "urgent_justification");
  }
  const spendStatus = v.expected_annual_spend_inr > r.spend_confirm_above_inr ? "unverified" : "not_required";
  const token = newToken();
  const { data, error } = await db
    .from("vendor_invites")
    .insert({
      token_hash: hashToken(token),
      company_name: v.company_name,
      contact_email: v.contact_email,
      needed_by: v.needed_by,
      category: v.category,
      expected_annual_spend_inr: v.expected_annual_spend_inr,
      reason: v.reason,
      urgent_justification: urgent ? v.urgent_justification : null,
      spend_status: spendStatus,
      requested_by: actor.id,
      status: "sent",
      expires_at: new Date(now.getTime() + r.expiry_days * 86_400_000).toISOString(),
    })
    .select("id, company_name, contact_email")
    .single();
  if (error || !data) throw new Error(`Could not create the invite: ${error?.message}`);
  const link = await inviteLink(token);
  const email = await sendInviteEmail(db, data, actor.name, link);
  await audit(db, actor.id, actor.role, "invite.created", data.id, { company: v.company_name, needed_by: v.needed_by, urgent, urgent_justification: urgent ? v.urgent_justification : null, spend: v.expected_annual_spend_inr, spend_status: spendStatus, email: `${email.status}: ${email.detail}` });
  return { id: data.id, link, email, spendStatus, urgent };
}

/** A fresh link (the old one stops working). */
export async function resendVendorInvite(db: Db, actor: { id: string; role: string; name: string }, inviteId: string, rules: Rules, now = new Date()) {
  const inv = await ownInvite(db, actor, inviteId);
  if (inv.status !== "sent") throw new InviteError("Only an invite that hasn't been accepted or cancelled can be resent.");
  const token = newToken();
  const { data: updated, error } = await db.from("vendor_invites")
    .update({ token_hash: hashToken(token), expires_at: new Date(now.getTime() + inviteRules(rules).expiry_days * 86_400_000).toISOString() })
    .eq("id", inviteId)
    .eq("status", "sent")
    .select("id")
    .maybeSingle();
  if (error || !updated) throw new InviteError("Couldn't replace the invite link. Refresh the page and try again.");
  const link = await inviteLink(token);
  const email = await sendInviteEmail(db, inv, actor.name, link);
  await audit(db, actor.id, actor.role, "invite.resent", inviteId, { email: `${email.status}: ${email.detail}` });
  return { link, email };
}

export async function cancelVendorInvite(db: Db, actor: { id: string; role: string }, inviteId: string) {
  const inv = await ownInvite(db, actor, inviteId);
  if (inv.status !== "sent") throw new InviteError("This invite has already been used or cancelled.");
  await db.from("vendor_invites").update({ status: "cancelled" }).eq("id", inviteId);
  await audit(db, actor.id, actor.role, "invite.cancelled", inviteId, { status: "cancelled" }, { status: inv.status });
}

async function ownInvite(db: Db, actor: { id: string; role: string }, inviteId: string) {
  const { data } = await db.from("vendor_invites").select("id, status, requested_by, company_name, contact_email").eq("id", inviteId).maybeSingle();
  if (!data || (data.requested_by !== actor.id && actor.role !== "admin")) throw new InviteError("Invite not found.");
  return data as { id: string; status: string; requested_by: string; company_name: string; contact_email: string };
}

/** Admin confirms (or rejects) spend above the threshold. Points apply from now; an open case's score is updated. */
export async function reviewInviteSpend(db: Db, actor: { id: string; role: string }, inviteId: string, confirm: boolean, rules: Rules, now = new Date()) {
  if (actor.role !== "admin") throw new InviteError("Only an admin can confirm spend.");
  const { data: inv } = await db.from("vendor_invites").select("id, status, spend_status, expected_annual_spend_inr, vendor_id").eq("id", inviteId).maybeSingle();
  if (!inv) throw new InviteError("Invite not found.");
  if (inv.status === "cancelled") throw new InviteError("A cancelled invite cannot have its spend confirmed.");
  if (inv.spend_status !== "unverified") throw new InviteError("This spend doesn't need confirming.");
  const status = confirm ? "confirmed" : "rejected";
  const { data: updated, error } = await db.from("vendor_invites")
    .update({ spend_status: status, spend_reviewed_by: actor.id, spend_reviewed_at: now.toISOString() })
    .eq("id", inviteId).eq("spend_status", "unverified").neq("status", "cancelled").select("id").maybeSingle();
  if (error || !updated) throw new InviteError("Couldn't update spend. Refresh the invite list and try again.");
  await audit(db, actor.id, "admin", confirm ? "invite.spend_confirmed" : "invite.spend_rejected", inviteId, { spend_status: status, spend: inv.expected_annual_spend_inr }, { spend_status: inv.spend_status });
  if (confirm && inv.vendor_id) {
    // Re-score the stored reasons: the spend line now earns its band's points.
    const { data: v } = await db.from("vendors").select("priority_score, priority_reasons")
      .eq("id", inv.vendor_id).eq("invite_id", inviteId).maybeSingle();
    if (!v) return;
    const w = (rules.priority_weights as typeof DEFAULT_RULES.priority_weights).annual_spend;
    const spend = Number(inv.expected_annual_spend_inr);
    const pts = Math.min(w.max, w.bands_inr.find((b) => b.below === null || spend < b.below)!.points);
    const reasons = ((v?.priority_reasons ?? []) as { signal: string; points: number; detail: string }[]).map((r) =>
      r.signal === "Expected yearly spend" ? { ...r, points: pts, detail: r.detail.replace(/\(.*\)$/, "(confirmed by an admin)") } : r,
    );
    const score = Math.min(100, reasons.reduce((s, r) => s + r.points, 0));
    await db.from("vendors").update({ priority_reasons: reasons, priority_score: score }).eq("id", inv.vendor_id);
  }
}

export type PublicInvite = { id: string; companyName: string; requesterName: string; neededBy: string; category: string; status: "valid" | "used" | "cancelled" | "expired" };

/** What the vendor sees on the invite page (no internal reason, spend or justification). */
export async function lookupInvite(db: Db, token: string, now = new Date()): Promise<PublicInvite | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { data: inv } = await db.from("vendor_invites").select("id, company_name, needed_by, category, status, expires_at, requested_by").eq("token_hash", hashToken(token)).maybeSingle();
  if (!inv) return null;
  const { data: who } = await db.from("profiles").select("full_name").eq("id", inv.requested_by).maybeSingle();
  const status = inv.status === "accepted" ? "used" : inv.status === "cancelled" ? "cancelled" : new Date(inv.expires_at) < now ? "expired" : "valid";
  return { id: inv.id, companyName: inv.company_name, requesterName: who?.full_name ?? "A Happy Vendors employee", neededBy: String(inv.needed_by), category: inv.category, status };
}

/** Continue an accepted invite only for the supplier account that claimed it. */
export async function ownsAcceptedInvite(db: Db, inviteId: string, ownerId: string): Promise<boolean> {
  const { data: invite } = await db.from("vendor_invites").select("vendor_id")
    .eq("id", inviteId).eq("status", "accepted").maybeSingle();
  if (!invite?.vendor_id) return false;
  const { data: vendor } = await db.from("vendors").select("id")
    .eq("id", invite.vendor_id).eq("owner_profile_id", ownerId).eq("invite_id", inviteId).maybeSingle();
  return !!vendor;
}

/** A retry by the vendor who already claimed the invite can continue their application. */
export async function startInvitedApplication(db: Db, ownerId: string, token: string) {
  const invite = await lookupInvite(db, token);
  if (invite?.status === "used" && await ownsAcceptedInvite(db, invite.id, ownerId)) return;
  await acceptVendorInvite(db, ownerId, token);
}

/**
 * The signed-in vendor accepts: the invite is bound to their (new or draft) application, which
 * inherits company name, contact email, category and expected spend. One use only.
 */
export async function acceptVendorInvite(db: Db, ownerId: string, token: string, now = new Date()): Promise<{ vendorId: string }> {
  const pub = await lookupInvite(db, token, now);
  if (!pub) throw new InviteError("This invite link isn't valid.");
  if (pub.status !== "valid") throw new InviteError(pub.status === "used" ? "This invite has already been used." : pub.status === "cancelled" ? "This invite was cancelled. Ask the person who invited you for a new one." : "This invite has expired. Ask the person who invited you for a new one.");
  const state = await applicationState(db, ownerId);
  if (state.kind === "pending" || state.kind === "locked") throw new InviteError("Your account already has a submitted application, so this invite can't be added to it.");
  let draft;
  try {
    draft = await ensureDraft(db, ownerId);
  } catch (e) {
    throw new InviteError(e instanceof DraftError ? e.message : "Couldn't start the application.");
  }
  if (draft.invite && draft.invite.id !== pub.id) {
    throw new InviteError("This account already has a draft for another invitation. Open this invite with a separate vendor account.");
  }
  const { data: inv } = await db.from("vendor_invites").select("id, company_name, contact_email, category, expected_annual_spend_inr, requested_by").eq("id", pub.id).single();
  const { data: sub } = await db.from("submissions").select("form_data").eq("id", draft.submissionId).single();
  const fd = { ...((sub?.form_data ?? {}) as Record<string, unknown>) };
  // Fill only what's empty: anything the vendor already typed stays theirs.
  const inherit: Record<string, unknown> = { legal_name: inv!.company_name, contact_email: inv!.contact_email, category: inv!.category, expected_annual_spend_inr: inv!.expected_annual_spend_inr || null };
  for (const [k, v] of Object.entries(inherit)) if (v !== null && (fd[k] === undefined || fd[k] === null || fd[k] === "")) fd[k] = v;
  fd._meta = { ...((fd._meta as object) ?? {}), invite: { id: inv!.id, company: inv!.company_name, requester: pub.requesterName, needed_by: pub.neededBy } };
  await db.from("submissions").update({ form_data: fd }).eq("id", draft.submissionId);
  await db
    .from("vendors")
    .update({ invite_id: inv!.id, legal_name: fd.legal_name ?? null, contact_email: fd.contact_email ?? null, category: fd.category ?? null, expected_annual_spend_inr: fd.expected_annual_spend_inr ?? null })
    .eq("id", draft.vendorId);
  const { error } = await db.from("vendor_invites").update({ status: "accepted", accepted_at: now.toISOString(), vendor_id: draft.vendorId }).eq("id", inv!.id).eq("status", "sent");
  if (error) throw new Error(`Could not accept the invite: ${error.message}`);
  await audit(db, ownerId, "vendor", "invite.accepted", inv!.id, { vendor_id: draft.vendorId });
  return { vendorId: draft.vendorId };
}

/** Admin dashboard: per requester — invites sent, share marked urgent, average need-by lead time. */
export function requesterStats(invites: { requested_by: string; created_at: string; needed_by: string; urgent_justification: string | null }[]) {
  const by = new Map<string, { sent: number; urgent: number; leadDays: number }>();
  for (const i of invites) {
    const e = by.get(i.requested_by) ?? { sent: 0, urgent: 0, leadDays: 0 };
    e.sent++;
    if (i.urgent_justification) e.urgent++;
    e.leadDays += Math.max(0, (new Date(`${i.needed_by}T00:00:00+05:30`).getTime() - new Date(i.created_at).getTime()) / 86_400_000);
    by.set(i.requested_by, e);
  }
  return [...by.entries()].map(([requestedBy, e]) => ({ requestedBy, sent: e.sent, urgentPct: Math.round((e.urgent / e.sent) * 100), avgLeadDays: Math.round((e.leadDays / e.sent) * 10) / 10 })).sort((a, b) => b.sent - a.sent);
}
