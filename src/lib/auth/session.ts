import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isRole, ROLE_HOME, type Role } from "./roles";

export type CurrentProfile = {
  id: string;
  email: string | null;
  fullName: string | null;
  role: Role;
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
    .select("id, email, full_name, role")
    .eq("id", user.id)
    .single();
  if (!profile || !isRole(profile.role)) return null;

  return { id: profile.id, email: profile.email, fullName: profile.full_name, role: profile.role };
});

/**
 * Server-side guard for pages, layouts and actions. The proxy already redirects,
 * but every protected area checks again here (defence in depth; RLS is the final layer).
 */
export async function requireRole(allowed: readonly Role[], nextPath?: string): Promise<CurrentProfile> {
  const profile = await getCurrentProfile();
  if (!profile) {
    redirect(nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : "/login");
  }
  if (!allowed.includes(profile.role)) {
    redirect(`/forbidden?home=${encodeURIComponent(ROLE_HOME[profile.role])}`);
  }
  return profile;
}
