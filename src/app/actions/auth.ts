"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isRole, requiredRolesFor, ROLE_HOME, safeNextPath, type Role } from "@/lib/auth/roles";
import { BROWSER_SESSION_COOKIE, cookieOptions, isLockedOut, LOCKOUT, SEEN_COOKIE, SIGNED_OUT_REASONS, signInPathForRole, type SignedOutReason } from "@/lib/auth/session-policy";
import { getAppSettings } from "@/lib/config/settings-cache";
import { InviteError, lookupInvite, ownsAcceptedInvite, startInvitedApplication } from "@/lib/invites/service";
import { linkBase } from "@/lib/site-url";

/** Start the session-policy cookies (idle timer + browser-session marker) after any sign-in. */
async function startSessionCookies() {
  const jar = await cookies();
  jar.set(SEEN_COOKIE, String(Date.now()), cookieOptions(60 * 60 * 24 * 30));
  jar.set(BROWSER_SESSION_COOKIE, "1", cookieOptions()); // no max-age: ends with the browser
}

async function audit(action: string, after: Record<string, unknown>, actorId: string | null = null, role = "system") {
  try {
    await createAdminClient().from("audit_log").insert({ actor_id: actorId, actor_role: role, action, entity: "auth", entity_id: null, after });
  } catch {
    // Auditing a sign-in attempt must never block the sign-in itself.
  }
}

function homeFor(role: Role, next: string | null) {
  const roles = next ? requiredRolesFor(next.split("?")[0]) : null;
  return next && (!roles || roles.includes(role)) ? next : ROLE_HOME[role];
}

// ───────────────────────────────────────────────────────────── suppliers: email link

export type MagicLinkState =
  | { status: "idle" }
  | { status: "requested"; email: string }
  | { status: "error"; kind: "invalid" | "rate_limited" | "failed"; message: string; email?: string };

const magicSchema = z.object({ email: z.email("Enter a valid email address."), next: z.string().optional() });

/**
 * Suppliers sign in (and register) with a one-time email link. New accounts are always vendors:
 * roles live in app_metadata, which only the service role can set.
 * Staff emails are not sent a link (staff use /staff with a password), and the reply is the same
 * as for anyone else, so the form doesn't reveal which emails are staff accounts.
 */
export async function sendMagicLink(_prev: MagicLinkState, formData: FormData): Promise<MagicLinkState> {
  const parsed = magicSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", kind: "invalid", message: parsed.error.issues[0]?.message ?? "Enter a valid email address." };
  const email = parsed.data.email.trim().toLowerCase();

  const { data: existing } = await createAdminClient().from("profiles").select("role").eq("email", email).maybeSingle();
  if (existing && existing.role !== "vendor") {
    await audit("auth.magic_link_refused_staff", {});
    return { status: "requested", email };
  }

  const callback = new URL("/auth/callback", await linkBase());
  const next = safeNextPath(parsed.data.next);
  if (next) callback.searchParams.set("next", next);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: callback.toString(), shouldCreateUser: true } });
  if (error) {
    await audit("auth.magic_link_request_failed", { status: error.status, code: error.code });
    if (error.status === 429 || /rate limit/i.test(error.message)) {
      return { status: "error", kind: "rate_limited", email, message: "The sign-in email service is limiting requests. Try again later." };
    }
    return { status: "error", kind: "failed", email, message: "We couldn't send the link just now. Please try again in a moment." };
  }
  await audit("auth.magic_link_request_accepted", {});
  return { status: "requested", email };
}

// ───────────────────────────────────────────────────────────── staff: email + password

export type StaffState = { error?: string; kind?: "credentials" | "vendor" | "locked" | "rate_limited" | "invalid" | "domain" };

const staffSchema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
  next: z.string().optional(),
});

const VENDOR_ON_STAFF_FORM = "This sign-in is for Happy Vendors staff. Suppliers, use the email link on the vendor page.";
const WRONG = "Email or password is incorrect.";

async function failuresSinceLastSuccess(email: string): Promise<number> {
  const db = createAdminClient();
  const windowStart = new Date(Date.now() - LOCKOUT.windowMinutes * 60_000).toISOString();
  const { data: ok } = await db.from("audit_log").select("at").eq("action", "auth.sign_in").eq("after->>email", email).order("at", { ascending: false }).limit(1).maybeSingle();
  const since = ok?.at && ok.at > windowStart ? ok.at : windowStart;
  const { count } = await db.from("audit_log").select("id", { count: "exact", head: true }).eq("action", "auth.sign_in_failed").eq("after->>email", email).gt("at", since);
  return count ?? 0;
}

export async function signInStaff(_prev: StaffState, formData: FormData): Promise<StaffState> {
  const parsed = staffSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input.", kind: "invalid" };
  const email = parsed.data.email.trim().toLowerCase();

  // Suppliers never use passwords (checked server-side, before any password attempt).
  const { data: profile } = await createAdminClient().from("profiles").select("role").eq("email", email).maybeSingle();
  if (profile?.role === "vendor") return { error: VENDOR_ON_STAFF_FORM, kind: "vendor" };

  if (isLockedOut(await failuresSinceLastSuccess(email))) {
    return { error: `Too many failed attempts. For your security, sign-in for this account is paused for ${LOCKOUT.windowMinutes} minutes. Contact an administrator if you need access sooner.`, kind: "locked" };
  }

  const { session_policy: policy } = await getAppSettings();
  const domain = policy.allowed_staff_email_domain?.trim().toLowerCase().replace(/^@/, "");
  if (domain && email.split("@")[1] !== domain) {
    await audit("auth.sign_in_failed", { email, reason: "domain not allowed" });
    return { error: WRONG, kind: "domain" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: parsed.data.password });
  if (error || !data.user) {
    if (error?.status === 429) return { error: "The sign-in service is limiting requests. Try again later.", kind: "rate_limited" };
    await audit("auth.sign_in_failed", { email });
    // Same message for an unknown email and a wrong password (no account enumeration).
    return isLockedOut(await failuresSinceLastSuccess(email))
      ? { error: `Too many failed attempts. For your security, sign-in for this account is paused for ${LOCKOUT.windowMinutes} minutes.`, kind: "locked" }
      : { error: WRONG, kind: "credentials" };
  }

  const { data: me } = await supabase.from("profiles").select("role, status, welcomed_at").eq("id", data.user.id).single();
  if (!isRole(me?.role) || me.role === "vendor" || me.status === "deactivated") {
    await supabase.auth.signOut();
    return me?.role === "vendor" ? { error: VENDOR_ON_STAFF_FORM, kind: "vendor" } : { error: WRONG, kind: "credentials" };
  }
  await createAdminClient().from("profiles").update({ last_reauth_at: new Date().toISOString() }).eq("id", data.user.id);
  await audit("auth.sign_in", { email, method: "password" }, data.user.id, me.role);
  await startSessionCookies();
  // First sign-in: a short role-specific welcome before the work area.
  redirect(me.welcomed_at ? homeFor(me.role, safeNextPath(parsed.data.next)) : "/welcome");
}

// ───────────────────────────────────────────────────────────── demo accounts (demo mode only)

const DEMO_EMAILS: Record<Role, string> = {
  vendor: process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test",
  requester: process.env.SEED_REQUESTER_EMAIL ?? "requester@vendorgate.test",
  reviewer: process.env.SEED_REVIEWER_EMAIL ?? "reviewer@vendorgate.test",
  admin: process.env.SEED_ADMIN_EMAIL ?? "admin@vendorgate.test",
};

/**
 * One click into a seeded demo account, only while the admin's demo mode is on. No password is
 * involved: the server generates a one-time email-link token and redeems it immediately, exactly
 * as if the demo person had clicked the link in their inbox (the session's method is "otp").
 */
/** The seeded supplier accounts a demo can open (same defaults as scripts/lib/seed-core.ts). */
const DEMO_VENDOR_ACCOUNTS: Record<string, string> = {
  vendor: DEMO_EMAILS.vendor,
  vendor2: process.env.SEED_VENDOR2_EMAIL ?? "vendor2@vendorgate.test",
  msme: process.env.SEED_MSME_VENDOR_EMAIL ?? "orders@kaverispices.example",
  existing: process.env.SEED_EXISTING_VENDOR_EMAIL ?? "sharma.traders@vendorgate.test",
};

export async function demoSignIn(formData: FormData) {
  const role = String(formData.get("role") ?? "");
  if (!isRole(role)) redirect("/");
  const back = role === "vendor" ? "/" : "/staff";
  if (!(await getAppSettings()).demo_mode) redirect(`${back}?error=demo_off`);

  const inviteToken = String(formData.get("demo_invite") ?? "");
  if (inviteToken && (role !== "vendor" || !/^[A-Za-z0-9_-]{20,100}$/.test(inviteToken))) redirect(back);
  const invitePath = `/invite/${inviteToken}`;
  const admin = createAdminClient();
  const supabase = await createClient();
  const account = String(formData.get("account") ?? "");
  const email = role === "vendor" && DEMO_VENDOR_ACCOUNTS[account] ? DEMO_VENDOR_ACCOUNTS[account] : DEMO_EMAILS[role];
  const { data: profile } = await admin.from("profiles").select("id, role").eq("email", email).maybeSingle();
  if (profile?.role !== role) redirect(`${inviteToken ? invitePath : back}?error=demo_missing`);
  if (inviteToken) {
    const { data: { user } } = await supabase.auth.getUser();
    // A demo invite may never replace another account in the current browser session.
    if (user && user.id !== profile.id) redirect(invitePath);
    const invite = await lookupInvite(admin, inviteToken);
    const canContinue = invite?.status === "used" && await ownsAcceptedInvite(admin, invite.id, profile.id);
    if (invite?.status !== "valid" && !canContinue) redirect(invitePath);
    if (user && canContinue) redirect("/vendor/apply");
  }
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data.properties?.hashed_token) redirect(`${inviteToken ? invitePath : back}?error=demo_missing`);

  // The token's own verification type ("magiclink" for an existing account).
  const type = (data.properties.verification_type === "signup" ? "signup" : "magiclink") as "signup" | "magiclink";
  const { error: vErr } = await supabase.auth.verifyOtp({ token_hash: data.properties.hashed_token, type });
  if (vErr) redirect(`${inviteToken ? invitePath : back}?error=demo_missing`);
  await audit("auth.demo_sign_in", { email, role }, profile.id, role);
  await startSessionCookies();
  if (inviteToken) {
    try {
      await startInvitedApplication(admin, profile.id, inviteToken);
    } catch (error) {
      const message = error instanceof InviteError ? error.message : "We couldn't start the application. Please try again.";
      redirect(`${invitePath}?error=${encodeURIComponent(message)}`);
    }
    redirect("/vendor/apply?invited=1");
  }
  redirect(homeFor(role, safeNextPath(String(formData.get("next") ?? "")) ));
}

// ───────────────────────────────────────────────────────────── sign out

export async function signOut(reason?: SignedOutReason | FormData) {
  const why = typeof reason === "string" && SIGNED_OUT_REASONS.includes(reason) ? reason : "manual";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  let role: Role = "vendor";
  if (user) {
    const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (isRole(me?.role)) role = me.role;
  }
  await supabase.auth.signOut();
  const jar = await cookies();
  jar.delete(SEEN_COOKIE);
  jar.delete(BROWSER_SESSION_COOKIE);
  redirect(`${signInPathForRole(role)}?signed_out=${why}`);
}

/** Bound form action for the idle timer: sign out with the "idle" banner, coming back to `next`. */
export async function signOutIdle(next: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  let role: Role = "vendor";
  if (user) {
    const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (isRole(me?.role)) role = me.role;
  }
  await supabase.auth.signOut();
  const jar = await cookies();
  jar.delete(SEEN_COOKIE);
  jar.delete(BROWSER_SESSION_COOKIE);
  const q = new URLSearchParams({ signed_out: "idle" });
  const safe = safeNextPath(next);
  if (safe) q.set("next", safe);
  redirect(`${signInPathForRole(role)}?${q}`);
}
