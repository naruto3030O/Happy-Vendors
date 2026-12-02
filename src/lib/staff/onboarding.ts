/**
 * Staff onboarding (Phase 7.5): no self-signup for staff.
 *
 *  - Admin invites a work email (must match the allowed staff domain, if one is set) with a role.
 *    The invite is a one-time link valid 48 h. Supabase's own email OTPs can't last that long, so the
 *    link is our token, stored only as a SHA-256 hash in auth_tokens (service role only).
 *  - The link opens "Create your password" (strength rules below); first sign-in shows a welcome.
 *  - "Forgot password?" sends a 1-hour reset link; the reply never says whether the email exists.
 *  - Deactivate: status → deactivated (RLS denies everything at once), the auth user is banned, every
 *    session is deleted, open cases are reassigned. History stays in the audit log.
 * Auth operations go through `AuthAdmin`, so the rules are unit-tested without a live Auth server.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendEmail, type EmailResult } from "@/lib/email/send";
import { linkBase } from "@/lib/site-url";
import type { Db } from "@/lib/pipeline/types";
import { redistributeFrom } from "@/lib/review/assign";
import { hashToken, newToken } from "@/lib/invites/service";

export const INVITE_TTL_MS = 48 * 3_600_000;
export const RESET_TTL_MS = 3_600_000;
export type StaffRole = "requester" | "reviewer" | "admin";
export const STAFF_ROLES: StaffRole[] = ["requester", "reviewer", "admin"];

export class OnboardingError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "OnboardingError";
  }
}

export type AuthAdmin = {
  createUser(p: { email: string; password: string; role: StaffRole; fullName: string }): Promise<{ id: string }>;
  setPassword(userId: string, password: string): Promise<void>;
  setBanned(userId: string, banned: boolean): Promise<void>;
  revokeSessions(userId: string): Promise<number>;
  lastSignIns(): Promise<Map<string, string | null>>;
};

export function supabaseAuthAdmin(db: SupabaseClient): AuthAdmin {
  return {
    async createUser(p) {
      const { data, error } = await db.auth.admin.createUser({ email: p.email, password: p.password, email_confirm: true, app_metadata: { role: p.role }, user_metadata: { full_name: p.fullName } });
      if (error || !data.user) throw new OnboardingError(/registered|exists/i.test(error?.message ?? "") ? "An account with this email already exists." : `Couldn't create the account: ${error?.message}`);
      return { id: data.user.id };
    },
    async setPassword(userId, password) {
      const { error } = await db.auth.admin.updateUserById(userId, { password });
      if (error) throw new OnboardingError(`Couldn't set the password: ${error.message}`);
    },
    async setBanned(userId, banned) {
      // ~100 years: a deactivated account can't sign in or refresh a session.
      const { error } = await db.auth.admin.updateUserById(userId, { ban_duration: banned ? "876000h" : "none" });
      if (error) throw new Error(`Couldn't ${banned ? "block" : "unblock"} sign-in: ${error.message}`);
    },
    async revokeSessions(userId) {
      const { data, error } = await db.rpc("revoke_user_sessions", { p_user_id: userId });
      if (error) throw new Error(`Couldn't end the sessions: ${error.message}`);
      return Number(data ?? 0);
    },
    async lastSignIns() {
      const m = new Map<string, string | null>();
      for (let page = 1; page < 50; page++) {
        const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
        if (error) break;
        for (const u of data.users) m.set(u.id, u.last_sign_in_at ?? null);
        if (data.users.length < 200) break;
      }
      return m;
    },
  };
}

/** Plain-language password rules; empty = strong enough. */
export function passwordProblems(pw: string, email: string): string[] {
  const out: string[] = [];
  if (pw.length < 12) out.push("at least 12 characters");
  if (!/[a-z]/.test(pw)) out.push("a lowercase letter");
  if (!/[A-Z]/.test(pw)) out.push("an uppercase letter");
  if (!/\d/.test(pw)) out.push("a number");
  if (!/[^A-Za-z0-9]/.test(pw)) out.push("a symbol");
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 3 && pw.toLowerCase().includes(local)) out.push("not your email name");
  if (/^(password|happyvendors|qwerty|letmein|welcome)/i.test(pw)) out.push("not a common password");
  return out;
}

async function audit(db: Db, actorId: string | null, action: string, entityId: string | null, after: unknown, before: unknown = null) {
  await db.from("audit_log").insert({ actor_id: actorId, actor_role: actorId ? "admin" : "system", action, entity: "profile", entity_id: entityId, before, after });
}

const link = async (path: string, token: string) => `${await linkBase()}${path}?token=${token}`;

export async function inviteStaff(
  db: Db,
  actor: { id: string; name: string },
  input: { email: string; role: string; fullName: string },
  opts: { allowedDomain: string | null; now?: Date },
): Promise<{ link: string; email: EmailResult }> {
  const now = opts.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new OnboardingError("Enter a valid work email.", "email");
  if (!STAFF_ROLES.includes(input.role as StaffRole)) throw new OnboardingError("Choose requester, reviewer or admin.", "role");
  const domain = opts.allowedDomain?.trim().toLowerCase().replace(/^@/, "");
  if (domain && email.split("@")[1] !== domain) throw new OnboardingError(`Staff emails must be @${domain} (Security settings).`, "email");
  const { data: existing } = await db.from("profiles").select("id, role, status").eq("email", email).maybeSingle();
  if (existing) throw new OnboardingError(existing.role === "vendor" ? "This email belongs to a supplier account." : existing.status === "deactivated" ? "This person has a deactivated account — reactivate it from the list instead." : "This person already has an account.", "email");
  // One live invite per email: a new invite replaces the old link.
  await db.from("auth_tokens").update({ cancelled_at: now.toISOString() }).eq("email", email).eq("kind", "staff_invite").is("used_at", null).is("cancelled_at", null);
  const token = newToken();
  const { data: row, error } = await db
    .from("auth_tokens")
    .insert({ kind: "staff_invite", email, role: input.role, full_name: input.fullName.trim() || null, token_hash: hashToken(token), expires_at: new Date(now.getTime() + INVITE_TTL_MS).toISOString(), created_by: actor.id })
    .select("id")
    .single();
  if (error || !row) throw new Error(`Couldn't create the invite: ${error?.message}`);
  const url = await link("/staff/accept", token);
  const sent = await sendEmail({
    to: email,
    subject: `${actor.name} invited you to Happy Vendors (${input.role})`,
    text: `Hello${input.fullName ? ` ${input.fullName}` : ""},\n\n${actor.name} has invited you to Happy Vendors as a ${input.role}. Create your password here (the link works once, for 48 hours):\n${url}`,
    html: `<p>Hello${input.fullName ? ` ${input.fullName.replace(/</g, "&lt;")}` : ""},</p><p>${actor.name} has invited you to Happy Vendors as a <strong>${input.role}</strong>.</p><p><a href="${url}">Create your password</a> — the link works once, for 48 hours.</p>`,
    idempotencyKey: `staff-invite-${row.id}`,
  });
  await audit(db, actor.id, "staff.invited", null, { email, role: input.role, invite_id: row.id, email_status: `${sent.status}: ${sent.detail}` });
  return { link: url, email: sent };
}

export async function cancelStaffInvite(db: Db, actorId: string, inviteId: string, now = new Date()) {
  const { data } = await db.from("auth_tokens").select("email").eq("id", inviteId).eq("kind", "staff_invite").maybeSingle();
  if (!data) throw new OnboardingError("Invite not found.");
  await db.from("auth_tokens").update({ cancelled_at: now.toISOString() }).eq("id", inviteId);
  await audit(db, actorId, "staff.invite_cancelled", null, { email: data.email, invite_id: inviteId });
}

export async function resendStaffInvite(db: Db, actor: { id: string; name: string }, inviteId: string, opts: { allowedDomain: string | null; now?: Date }) {
  const { data } = await db.from("auth_tokens").select("email, role, full_name").eq("id", inviteId).eq("kind", "staff_invite").maybeSingle();
  if (!data) throw new OnboardingError("Invite not found.");
  return inviteStaff(db, actor, { email: data.email, role: data.role, fullName: data.full_name ?? "" }, opts);
}

export type TokenState = { id: string; email: string; role: StaffRole | null; fullName: string | null; status: "valid" | "used" | "cancelled" | "expired" };

export async function lookupToken(db: Db, kind: "staff_invite" | "password_reset", token: string, now = new Date()): Promise<TokenState | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { data: t } = await db.from("auth_tokens").select("id, email, role, full_name, expires_at, used_at, cancelled_at").eq("token_hash", hashToken(token)).eq("kind", kind).maybeSingle();
  if (!t) return null;
  const status = t.used_at ? "used" : t.cancelled_at ? "cancelled" : new Date(t.expires_at) < now ? "expired" : "valid";
  return { id: t.id, email: t.email, role: t.role, fullName: t.full_name, status };
}

function tokenError(s: TokenState | null, what: string): never {
  if (!s) throw new OnboardingError(`This ${what} link isn't valid.`);
  throw new OnboardingError(s.status === "used" ? `This ${what} link has already been used.` : s.status === "cancelled" ? `This ${what} link was cancelled.` : `This ${what} link has expired. Ask for a new one.`);
}

/** "Create your password" from an invite. Returns the email so the caller can sign the person in. */
export async function acceptStaffInvite(db: Db, auth: AuthAdmin, token: string, input: { password: string; fullName: string }, now = new Date()): Promise<{ email: string; role: StaffRole }> {
  const t = await lookupToken(db, "staff_invite", token, now);
  if (!t || t.status !== "valid") tokenError(t, "invite");
  const problems = passwordProblems(input.password, t.email);
  if (problems.length) throw new OnboardingError(`Your password needs ${problems.join(", ")}.`, "password");
  const fullName = input.fullName.trim() || t.fullName || t.email.split("@")[0];
  const { id } = await auth.createUser({ email: t.email, password: input.password, role: t.role!, fullName });
  await db.from("profiles").upsert({ id, email: t.email, role: t.role, full_name: fullName, status: "active" }, { onConflict: "id" });
  await db.from("auth_tokens").update({ used_at: now.toISOString() }).eq("id", t.id);
  await audit(db, null, "staff.invite_accepted", id, { email: t.email, role: t.role });
  return { email: t.email, role: t.role! };
}

/** Always "sent" to the caller (no account enumeration); returns the link only so demo mode can show it. */
export async function requestPasswordReset(db: Db, email: string, now = new Date()): Promise<{ link: string | null }> {
  const e = email.trim().toLowerCase();
  const { data: p } = await db.from("profiles").select("id, role, status").eq("email", e).maybeSingle();
  if (!p || p.role === "vendor" || p.status !== "active") return { link: null };
  await db.from("auth_tokens").update({ cancelled_at: now.toISOString() }).eq("email", e).eq("kind", "password_reset").is("used_at", null).is("cancelled_at", null);
  const token = newToken();
  await db.from("auth_tokens").insert({ kind: "password_reset", email: e, token_hash: hashToken(token), expires_at: new Date(now.getTime() + RESET_TTL_MS).toISOString() });
  const url = await link("/staff/reset", token);
  const sent = await sendEmail({ to: e, subject: "Reset your Happy Vendors password", text: `Reset your password here (the link works once, for 1 hour):\n${url}\n\nIf you didn't ask for this, ignore this email.`, html: `<p><a href="${url}">Reset your password</a> — the link works once, for 1 hour.</p><p>If you didn't ask for this, ignore this email.</p>` });
  await audit(db, null, "staff.password_reset_requested", p.id, { email_status: `${sent.status}: ${sent.detail}` });
  return { link: url };
}

export async function resetPassword(db: Db, auth: AuthAdmin, token: string, password: string, now = new Date()): Promise<{ email: string }> {
  const t = await lookupToken(db, "password_reset", token, now);
  if (!t || t.status !== "valid") tokenError(t, "reset");
  const problems = passwordProblems(password, t.email);
  if (problems.length) throw new OnboardingError(`Your password needs ${problems.join(", ")}.`, "password");
  const { data: p } = await db.from("profiles").select("id, status").eq("email", t.email).maybeSingle();
  if (!p || p.status !== "active") throw new OnboardingError("This account can't sign in.");
  await auth.setPassword(p.id, password);
  await auth.revokeSessions(p.id); // a reset signs out every other device
  await db.from("auth_tokens").update({ used_at: now.toISOString() }).eq("id", t.id);
  await audit(db, null, "staff.password_reset", p.id, {});
  return { email: t.email };
}

export async function deactivateStaff(db: Db, auth: AuthAdmin, actor: { id: string }, profileId: string, now = new Date()): Promise<{ sessionsEnded: number; casesMoved: number }> {
  if (profileId === actor.id) throw new OnboardingError("You can't deactivate your own account.");
  const { data: p } = await db.from("profiles").select("id, role, status, email").eq("id", profileId).maybeSingle();
  if (!p || p.role === "vendor") throw new OnboardingError("Staff member not found.");
  if (p.status === "deactivated") throw new OnboardingError("Already deactivated.");
  if (p.role === "admin") {
    const { count } = await db.from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin").eq("status", "active");
    if ((count ?? 0) <= 1) throw new OnboardingError("You can't deactivate the last admin.");
  }
  // Order matters: data access ends first (RLS checks status), then sign-in, then live sessions.
  await db.from("profiles").update({ status: "deactivated", deactivated_at: now.toISOString(), is_out_of_office: true }).eq("id", profileId);
  await auth.setBanned(profileId, true);
  const sessionsEnded = await auth.revokeSessions(profileId);
  const casesMoved = await redistributeFrom(db, profileId, actor.id, now);
  await audit(db, actor.id, "staff.deactivated", profileId, { email: p.email, sessions_ended: sessionsEnded, cases_moved: casesMoved }, { status: p.status });
  return { sessionsEnded, casesMoved };
}

export async function reactivateStaff(db: Db, auth: AuthAdmin, actor: { id: string }, profileId: string) {
  const { data: p } = await db.from("profiles").select("status, email").eq("id", profileId).maybeSingle();
  if (!p || p.status !== "deactivated") throw new OnboardingError("This account isn't deactivated.");
  await auth.setBanned(profileId, false);
  await db.from("profiles").update({ status: "active", deactivated_at: null, is_out_of_office: false }).eq("id", profileId);
  await audit(db, actor.id, "staff.reactivated", profileId, { email: p.email }, { status: "deactivated" });
}
