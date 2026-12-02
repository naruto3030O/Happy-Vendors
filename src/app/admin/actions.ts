"use server";

import type { EmailResult } from "@/lib/email/send";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/session";
import { clearSettingsCache } from "@/lib/config/settings-cache";
import {
  checklistVersions,
  ruleVersions,
  saveChecklist,
  savePartners,
  saveRules,
  saveSettings,
  snapshots,
} from "@/lib/config/versions";
import { isRole } from "@/lib/auth/roles";
import { setAvailability } from "@/lib/review/case";
import { slaSweep, type SweepReport } from "@/lib/review/sla";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { getAppSettings } from "@/lib/config/settings-cache";
import { loadActiveRules } from "@/lib/config/active";
import { reviewInviteSpend } from "@/lib/invites/service";
import { cancelStaffInvite, deactivateStaff, inviteStaff, OnboardingError, reactivateStaff, resendStaffInvite, supabaseAuthAdmin } from "@/lib/staff/onboarding";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (e: unknown, fallback: string): { ok: false; error: string } => ({ ok: false, error: e instanceof Error && e.message ? e.message : fallback });

async function admin() {
  return requireRole(["admin"], "/admin");
}

export async function saveRulesAction(data: unknown): Promise<Result<{ version: number }>> {
  const me = await admin();
  try {
    const r = await saveRules(createAdminClient(), me.id, data);
    revalidatePath("/admin/rules");
    return { ok: true, ...r };
  } catch (e) {
    return fail(e, "Couldn't save the rules.");
  }
}

export async function restoreRulesAction(version: number): Promise<Result<{ version: number }>> {
  const me = await admin();
  const db = createAdminClient();
  try {
    const v = (await ruleVersions(db)).find((x) => x.version === version);
    if (!v) throw new Error("Version not found.");
    const r = await saveRules(db, me.id, v.data, "rules.restored");
    revalidatePath("/admin/rules");
    return { ok: true, ...r };
  } catch (e) {
    return fail(e, "Couldn't restore that version.");
  }
}

export async function saveChecklistAction(items: unknown): Promise<Result<{ version: number }>> {
  const me = await admin();
  try {
    const r = await saveChecklist(createAdminClient(), me.id, items);
    revalidatePath("/admin/checklist");
    return { ok: true, ...r };
  } catch (e) {
    return fail(e, "Couldn't save the checklist.");
  }
}

export async function restoreChecklistAction(version: number): Promise<Result<{ version: number }>> {
  const me = await admin();
  const db = createAdminClient();
  try {
    const v = (await checklistVersions(db)).find((x) => x.version === version);
    if (!v) throw new Error("Version not found.");
    const r = await saveChecklist(db, me.id, v.items, "checklist.restored");
    revalidatePath("/admin/checklist");
    return { ok: true, ...r };
  } catch (e) {
    return fail(e, "Couldn't restore that version.");
  }
}

export async function saveSettingsAction(doc: unknown): Promise<Result<{ version: number }>> {
  const me = await admin();
  try {
    const r = await saveSettings(createAdminClient(), me.id, doc);
    clearSettingsCache(); // the proxy and sign-in pages pick the new policy up at once on this instance
    revalidatePath("/admin", "layout");
    return { ok: true, version: r.version };
  } catch (e) {
    return fail(e, "Couldn't save the settings.");
  }
}

export async function restoreSnapshotAction(kind: "settings" | "strategic_partners", version: number): Promise<Result<{ version: number }>> {
  const me = await admin();
  const db = createAdminClient();
  try {
    const v = (await snapshots(db, kind)).find((x) => x.version === version);
    if (!v) throw new Error("Version not found.");
    const r = kind === "settings" ? await saveSettings(db, me.id, v.data) : await savePartners(db, me.id, v.data);
    clearSettingsCache();
    revalidatePath("/admin", "layout");
    return { ok: true, version: r.version };
  } catch (e) {
    return fail(e, "Couldn't restore that version.");
  }
}

export async function savePartnersAction(list: unknown): Promise<Result<{ version: number }>> {
  const me = await admin();
  try {
    const r = await savePartners(createAdminClient(), me.id, list);
    revalidatePath("/admin/partners");
    return { ok: true, version: r.version };
  } catch (e) {
    return fail(e, "Couldn't save the partner list.");
  }
}

// ───────────────────────────────────────────────────────────── users

/** Roles live in app_metadata (service role only) and are copied to profiles (Assumption 9). */
export async function setRoleAction(formData: FormData): Promise<void> {
  const me = await admin();
  const id = String(formData.get("id") ?? "");
  const role = String(formData.get("role") ?? "");
  if (!isRole(role) || role === "vendor") return; // suppliers are never made by role change (requester / reviewer / admin only)
  const db = createAdminClient();
  const { data: before } = await db.from("profiles").select("role").eq("id", id).single();
  if (!before || before.role === "vendor" || before.role === role) return;
  if (id === me.id && role !== "admin") {
    const { count } = await db.from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
    if ((count ?? 0) <= 1) return; // never remove the last admin
  }
  await db.auth.admin.updateUserById(id, { app_metadata: { role } });
  await db.from("profiles").update({ role }).eq("id", id);
  await db.from("audit_log").insert({ actor_id: me.id, actor_role: "admin", action: "user.role_changed", entity: "profile", entity_id: id, before: { role: before.role }, after: { role } });
  revalidatePath("/admin/users");
}

export async function setOutOfOfficeAction(formData: FormData): Promise<void> {
  const me = await admin();
  await setAvailability(createAdminClient(), { profileId: String(formData.get("id")), actorId: me.id, outOfOffice: formData.get("out") === "1" });
  revalidatePath("/admin/users");
}

export type InviteStaffState = { ok?: boolean; error?: string; link?: string | null; email?: EmailResult };

/** Admin → Users → "Invite staff" (no self-signup for staff). Demo mode shows the link on screen. */
export async function inviteStaffAction(_prev: InviteStaffState, formData: FormData): Promise<InviteStaffState> {
  const me = await admin();
  const db = createAdminClient();
  const settings = await getAppSettings();
  try {
    const r = await inviteStaff(db, { id: me.id, name: me.fullName ?? "An administrator" }, { email: String(formData.get("email") ?? ""), role: String(formData.get("role") ?? ""), fullName: String(formData.get("full_name") ?? "") }, { allowedDomain: settings.session_policy.allowed_staff_email_domain });
    revalidatePath("/admin/users");
    return { ok: true, link: settings.demo_mode ? r.link : null, email: r.email };
  } catch (e) {
    return { error: e instanceof OnboardingError ? e.message : "Couldn't create the invite." };
  }
}

export async function resendStaffInviteAction(_prev: InviteStaffState, formData: FormData): Promise<InviteStaffState> {
  const me = await admin();
  const settings = await getAppSettings();
  try {
    const result = await resendStaffInvite(createAdminClient(), { id: me.id, name: me.fullName ?? "An administrator" }, String(formData.get("id")), { allowedDomain: settings.session_policy.allowed_staff_email_domain });
    revalidatePath("/admin/users");
    return { ok: true, email: result.email, link: settings.demo_mode ? result.link : null };
  } catch (e) {
    return { error: e instanceof OnboardingError ? e.message : "Couldn't resend the invite." };
  }
}

export async function cancelStaffInviteAction(formData: FormData) {
  const me = await admin();
  await cancelStaffInvite(createAdminClient(), me.id, String(formData.get("id")));
  revalidatePath("/admin/users");
}

/** Deactivate: sessions end now, sign-in blocked, open cases reassigned; history kept in the audit log. */
export async function deactivateStaffAction(formData: FormData) {
  const me = await admin();
  const db = createAdminClient();
  try {
    const r = await deactivateStaff(db, supabaseAuthAdmin(db), { id: me.id }, String(formData.get("id")));
    redirect(`/admin/users?done=${encodeURIComponent(`Deactivated: ${r.sessionsEnded} session(s) ended, ${r.casesMoved} open case(s) reassigned.`)}`);
  } catch (e) {
    if (e instanceof OnboardingError) redirect(`/admin/users?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
}

export async function reactivateStaffAction(formData: FormData) {
  const me = await admin();
  const db = createAdminClient();
  try {
    await reactivateStaff(db, supabaseAuthAdmin(db), { id: me.id }, String(formData.get("id")));
  } catch (e) {
    if (e instanceof OnboardingError) redirect(`/admin/users?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath("/admin/users");
}

/** Vendor invites: confirm or reject requester-entered spend above the threshold. */
export async function reviewSpendAction(formData: FormData) {
  const me = await admin();
  const db = createAdminClient();
  const { rules } = await loadActiveRules(db);
  try {
    await reviewInviteSpend(db, { id: me.id, role: "admin" }, String(formData.get("id")), formData.get("confirm") === "1", rules);
  } catch (e) {
    redirect(`/admin/invites?error=${encodeURIComponent(e instanceof Error ? e.message : "Couldn't update.")}`);
  }
  revalidatePath("/admin", "layout");
}

// ───────────────────────────────────────────────────────────── SLA job on demand

export async function runSlaSweepAction(): Promise<Result<{ report: SweepReport }>> {
  const me = await admin();
  try {
    const db = createAdminClient();
    const report = await slaSweep(db);
    await db.from("audit_log").insert({ actor_id: me.id, actor_role: "admin", action: "sla.sweep_manual", entity: "system", entity_id: null, after: report });
    revalidatePath("/admin");
    return { ok: true, report };
  } catch (e) {
    return fail(e, "The SLA check failed.");
  }
}
