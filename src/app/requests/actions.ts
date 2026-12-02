"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { loadActiveRules } from "@/lib/config/active";
import { getAppSettings } from "@/lib/config/settings-cache";
import { cancelVendorInvite, createVendorInvite, InviteError, resendVendorInvite } from "@/lib/invites/service";
import type { EmailResult } from "@/lib/email/send";
import { createAdminClient } from "@/lib/supabase/admin";

export type InviteFormState = { ok?: boolean; error?: string; field?: string; link?: string | null; email?: EmailResult; company?: string; id?: string; urgent?: boolean; spendStatus?: string };

const actorOf = (me: { id: string; role: string; fullName: string | null; email: string | null }) => ({ id: me.id, role: me.role, name: me.fullName ?? me.email ?? "A colleague" });

export async function createInviteAction(_prev: InviteFormState, fd: FormData): Promise<InviteFormState> {
  const me = await requireRole(["requester", "admin"], "/requests");
  const db = createAdminClient();
  try {
    const { rules } = await loadActiveRules(db);
    const demo = (await getAppSettings()).demo_mode;
    const company = String(fd.get("company_name") ?? "").trim();
    const r = await createVendorInvite(db, actorOf(me), rules, {
      company_name: company,
      contact_email: String(fd.get("contact_email") ?? ""),
      needed_by: String(fd.get("needed_by") ?? ""),
      category: String(fd.get("category") ?? ""),
      expected_annual_spend_inr: String(fd.get("expected_annual_spend_inr") ?? "0").replace(/[^\d]/g, "") || "0",
      reason: String(fd.get("reason") ?? ""),
      urgent_justification: String(fd.get("urgent_justification") ?? ""),
    });
    revalidatePath("/requests");
    return { ok: true, id: r.id, company, link: demo ? r.link : null, email: r.email, urgent: r.urgent, spendStatus: r.spendStatus };
  } catch (e) {
    if (e instanceof InviteError) return { error: e.message, field: e.field };
    console.error("invite.create_failed");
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

export async function resendInviteAction(_prev: InviteFormState, fd: FormData): Promise<InviteFormState> {
  const me = await requireRole(["requester", "admin"], "/requests");
  const db = createAdminClient();
  try {
    const { rules } = await loadActiveRules(db);
    const demo = (await getAppSettings()).demo_mode;
    const result = await resendVendorInvite(db, actorOf(me), String(fd.get("id")), rules);
    revalidatePath("/requests");
    return { ok: true, email: result.email, link: demo ? result.link : null };
  } catch (e) {
    return { error: e instanceof InviteError ? e.message : "Couldn't resend the invite." };
  }
}
