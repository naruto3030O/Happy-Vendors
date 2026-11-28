"use server";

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
  if (!isRole(role) || role === "vendor") return; // suppliers are never made by role change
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

export async function createStaffAction(_prev: Result, formData: FormData): Promise<Result> {
  const me = await admin();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const fullName = String(formData.get("full_name") ?? "").trim();
  const role = String(formData.get("role") ?? "reviewer");
  const password = String(formData.get("password") ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: "Enter a valid email." };
  if (!["reviewer", "admin"].includes(role)) return { ok: false, error: "Choose reviewer or admin." };
  if (password.length < 12) return { ok: false, error: "Use a temporary password of at least 12 characters." };
  const db = createAdminClient();
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role }, user_metadata: { full_name: fullName } });
  if (error || !data.user) return { ok: false, error: error?.message ?? "Couldn't create the account." };
  await db.from("profiles").upsert({ id: data.user.id, role, full_name: fullName || null, email }, { onConflict: "id" });
  await db.from("audit_log").insert({ actor_id: me.id, actor_role: "admin", action: "user.created", entity: "profile", entity_id: data.user.id, after: { email, role } });
  revalidatePath("/admin/users");
  return { ok: true };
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
