"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { loadActiveRules } from "@/lib/config/active";
import { getAppSettings } from "@/lib/config/settings-cache";
import { cancelVendorInvite, createVendorInvite, InviteError, resendVendorInvite } from "@/lib/invites/service";
import { createAdminClient } from "@/lib/supabase/admin";

export type InviteFormState = { ok?: boolean; error?: string; field?: string; link?: string | null; email?: string; urgent?: boolean; spendStatus?: string };

const actorOf = (me: { id: string; role: string; fullName: string | null; email: string | null }) => ({ id: me.id, role: me.role, name: me.fullName ?? me.email ?? "A colleague" });

export async function createInviteAction(_prev: InviteFormState, fd: FormData): Promise<InviteFormState> {
  const me = await requireRole(["requester", "admin"], "/requests");
  const db = createAdminClient();
  try {
    const { rules } = await loadActiveRules(db);
    const r = await createVendorInvite(db, actorOf(me), rules, {
      company_name: String(fd.get("company_name") ?? ""),
      contact_email: String(fd.get("contact_email") ?? ""),
      needed_by: String(fd.get("needed_by") ?? ""),
      category: String(fd.get("category") ?? ""),
      expected_annual_spend_inr: String(fd.get("expected_annual_spend_inr") ?? "0").replace(/[^\d]/g, "") || "0",
      reason: String(fd.get("reason") ?? ""),
      urgent_justification: String(fd.get("urgent_justification") ?? ""),
    });
    revalidatePath("/requests");
    const demo = (await getAppSettings()).demo_mode;
    return { ok: true, link: demo ? r.link : null, email: r.email.status === "sent" ? "emailed" : `not emailed (${r.email.detail})`, urgent: r.urgent, spendStatus: r.spendStatus };
  } catch (e) {
    if (e instanceof InviteError) return { error: e.message, field: e.field };
    console.error("createInvite", e);
    return { error: "We couldn't create the invite. Please try again." };
  }
}

export async function cancelInviteAction(fd: FormData) {
  const me = await requireRole(["requester", "admin"], "/requests");
  try {
    await cancelVendorInvite(createAdminClient(), actorOf(me), String(fd.get("id")));
  } catch (e) {
    redirect(`/requests?error=${encodeURIComponent(e instanceof Error ? e.message : "Couldn't cancel.")}`);
  }
  revalidatePath("/requests");
}

export async function resendInviteAction(fd: FormData) {
  const me = await requireRole(["requester", "admin"], "/requests");
  const db = createAdminClient();
  let link: string;
  try {
    const { rules } = await loadActiveRules(db);
    ({ link } = await resendVendorInvite(db, actorOf(me), String(fd.get("id")), rules));
  } catch (e) {
    redirect(`/requests?error=${encodeURIComponent(e instanceof Error ? e.message : "Couldn't resend.")}`);
  }
  // Demo mode shows the fresh link on screen (email may not be set up).
  redirect((await getAppSettings()).demo_mode ? `/requests?resent=1&demo_link=${encodeURIComponent(link)}` : "/requests?resent=1");
}
