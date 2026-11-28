import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SIGNED_OUT_HEADER } from "./session-policy";
import { createClient } from "@/lib/supabase/server";
import { isRole, ROLE_HOME, type Role } from "./roles";

export type CurrentProfile = {
  id: string;
  email: string | null;
  fullName: string | null;
  role: Role;
  welcomedAt?: string | null;
};

/**
 * Data Access Layer: the one place that resolves "who is this request".
 * getUser() validates the JWT with Supabase Auth (cookies alone are not trusted).
 * Cached per request so layouts and pages share one lookup.
 */
export const getCurrentProfile = cache(async (): Promise<CurrentProfile | null> => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, status, welcomed_at")
    .eq("id", user.id)
    .single();
  // A deactivated account is treated as signed out everywhere (RLS also denies it all data).
  if (!profile || !isRole(profile.role) || profile.status === "deactivated") return null;

  return { id: profile.id, email: profile.email, fullName: profile.full_name, role: profile.role, welcomedAt: profile.welcomed_at ?? null };
});

/**
 * Server-side guard for pages, layouts and actions. The proxy already redirects,
 * but every protected area checks again here (defence in depth; RLS is the final layer).
 * Signed-out visitors go to the right sign-in page ("/" suppliers, "/staff" staff) and come back
 * to `nextPath` afterwards; if the proxy just ended the session, the reason is shown there.
 */
export async function requireRole(allowed: readonly Role[], nextPath?: string): Promise<CurrentProfile> {
  const profile = await getCurrentProfile();
  if (!profile) {
    const h = await headers();
    const reason = h.get(SIGNED_OUT_HEADER);
    const page = allowed.includes("vendor") ? "/" : "/staff";
    const q = new URLSearchParams();
    if (reason) q.set("signed_out", reason);
    if (nextPath) q.set("next", nextPath);
    redirect(q.size ? `${page}?${q}` : page);
  }
  if (!allowed.includes(profile.role)) {
    redirect(`/forbidden?home=${encodeURIComponent(ROLE_HOME[profile.role])}`);
  }
  return profile;
}
