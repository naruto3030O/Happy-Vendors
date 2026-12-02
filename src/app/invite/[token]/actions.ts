"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { InviteError, startInvitedApplication } from "@/lib/invites/service";
import { cookies } from "next/headers";
import { BROWSER_SESSION_COOKIE, SEEN_COOKIE } from "@/lib/auth/session-policy";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/** The signed-in supplier accepts the invite: their (new or draft) application inherits its details. */
export async function acceptInviteAction(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const me = await requireRole(["vendor"], `/invite/${token}`);
  try {
    await startInvitedApplication(createAdminClient(), me.id, token);
  } catch (e) {
    const msg = e instanceof InviteError ? e.message : "We couldn't accept this invite. Please try again.";
    if (!(e instanceof InviteError)) console.error("invite.accept_failed");
    redirect(`/invite/${token}?error=${encodeURIComponent(msg)}`);
  }
  redirect("/vendor/apply?invited=1");
}

export async function signOutForInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) redirect("/");
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) redirect(`/invite/${token}?error=Could+not+sign+out.+Try+again+or+open+the+invite+in+a+private+window.`);
  const jar = await cookies();
  jar.delete(SEEN_COOKIE);
  jar.delete(BROWSER_SESSION_COOKIE);
  redirect(`/invite/${token}`);
}
