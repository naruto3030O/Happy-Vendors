"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { BROWSER_SESSION_COOKIE, cookieOptions, SEEN_COOKIE } from "@/lib/auth/session-policy";
import { getAppSettings } from "@/lib/config/settings-cache";
import { acceptStaffInvite, OnboardingError, requestPasswordReset, resetPassword, supabaseAuthAdmin } from "@/lib/staff/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type PasswordState = { error?: string };

async function signIn(email: string, password: string) {
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return false;
  const jar = await cookies();
  jar.set(SEEN_COOKIE, String(Date.now()), cookieOptions(60 * 60 * 24 * 30));
  jar.set(BROWSER_SESSION_COOKIE, "1", cookieOptions());
  return true;
}

/** "Create your password" from a staff invite, then straight in to the first-login welcome. */
export async function acceptInviteAction(_prev: PasswordState, fd: FormData): Promise<PasswordState> {
  const token = String(fd.get("token") ?? "");
  const password = String(fd.get("password") ?? "");
  if (password !== String(fd.get("confirm") ?? "")) return { error: "The two passwords don't match." };
  const db = createAdminClient();
  let email: string;
  try {
    ({ email } = await acceptStaffInvite(db, supabaseAuthAdmin(db), token, { password, fullName: String(fd.get("full_name") ?? "") }));
  } catch (e) {
    if (e instanceof OnboardingError) return { error: e.message };
    console.error("acceptStaffInvite", e);
    return { error: "We couldn't create your account. Please try again." };
  }
  if (!(await signIn(email, password))) redirect("/staff?signed_out=manual");
  redirect("/welcome");
}

export type ForgotState = { sent?: boolean; demoLink?: string | null };

/** Same answer whether or not the email exists (no enumeration). Demo mode shows the link on screen. */
export async function forgotPasswordAction(_prev: ForgotState, fd: FormData): Promise<ForgotState> {
  const email = String(fd.get("email") ?? "").trim();
  if (!email) return {};
  const { link } = await requestPasswordReset(createAdminClient(), email);
  return { sent: true, demoLink: (await getAppSettings()).demo_mode ? link : null };
}

export async function resetPasswordAction(_prev: PasswordState, fd: FormData): Promise<PasswordState> {
  const token = String(fd.get("token") ?? "");
  const password = String(fd.get("password") ?? "");
  if (password !== String(fd.get("confirm") ?? "")) return { error: "The two passwords don't match." };
  const db = createAdminClient();
  let email: string;
  try {
    ({ email } = await resetPassword(db, supabaseAuthAdmin(db), token, password));
  } catch (e) {
    if (e instanceof OnboardingError) return { error: e.message };
    console.error("resetPassword", e);
    return { error: "We couldn't reset your password. Please try again." };
  }
  if (!(await signIn(email, password))) redirect("/staff?signed_out=manual");
  redirect("/welcome");
}

export async function finishWelcomeAction() {
  const me = await requireRole(["requester", "reviewer", "admin"], "/welcome");
  await createAdminClient().from("profiles").update({ welcomed_at: new Date().toISOString() }).eq("id", me.id);
  redirect(me.role === "requester" ? "/requests" : me.role === "admin" ? "/admin" : "/reviewer");
}
