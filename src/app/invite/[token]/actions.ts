"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { acceptVendorInvite, InviteError } from "@/lib/invites/service";
import { createAdminClient } from "@/lib/supabase/admin";

/** The signed-in supplier accepts the invite: their (new or draft) application inherits its details. */
export async function acceptInviteAction(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const me = await requireRole(["vendor"], `/invite/${token}`);
  try {
    await acceptVendorInvite(createAdminClient(), me.id, token);
  } catch (e) {
    const msg = e instanceof InviteError ? e.message : "We couldn't accept this invite. Please try again.";
    if (!(e instanceof InviteError)) console.error("acceptInvite", e);
    redirect(`/invite/${token}?error=${encodeURIComponent(msg)}`);
  }
  redirect("/vendor/apply?invited=1");
}
