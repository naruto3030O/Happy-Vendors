"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isRole, ROLE_HOME, safeNextPath } from "@/lib/auth/roles";
import { siteUrl } from "@/lib/env";

export type LoginState = { error?: string; info?: string };

const passwordSchema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
  next: z.string().optional(),
});

/** Staff (and seeded demo users) sign in with email + password. */
export async function signInWithPassword(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = passwordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  // Same message for unknown email and wrong password (no account enumeration).
  if (error || !data.user) return { error: "Email or password is incorrect." };

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.user.id).single();
  if (!isRole(profile?.role)) {
    await supabase.auth.signOut();
    return { error: "Your account has no role assigned. Contact an administrator." };
  }

  redirect(safeNextPath(parsed.data.next) ?? ROLE_HOME[profile.role]);
}

const magicSchema = z.object({
  email: z.email("Enter a valid email address."),
  next: z.string().optional(),
});

/**
 * Vendors sign in (and self-register) with an email magic link.
 * New accounts always get the 'vendor' role: roles come from app_metadata,
 * which only the service role can set.
 */
export async function sendMagicLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = magicSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const callback = new URL("/auth/callback", siteUrl());
  const next = safeNextPath(parsed.data.next);
  if (next) callback.searchParams.set("next", next);

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data.email,
    options: { emailRedirectTo: callback.toString(), shouldCreateUser: true },
  });
  if (error) {
    return { error: error.status === 429 ? "Too many requests. Please wait a minute and try again." : "We couldn't send the link. Please try again." };
  }
  return { info: `Check ${parsed.data.email} for a sign-in link. Open it in this same browser.` };
}
