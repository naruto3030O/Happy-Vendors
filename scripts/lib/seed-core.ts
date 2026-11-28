/**
 * Seeding building blocks shared by `npm run seed` and `npm run demo:reset`.
 * Roles are written to app_metadata (only the service role can set it); the
 * on_auth_user_created trigger copies it into public.profiles.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CHECKLIST, DEFAULT_RULES, DEFAULT_SETTINGS } from "../../src/lib/config/defaults";

export const USERS = [
  { role: "admin", email: process.env.SEED_ADMIN_EMAIL ?? "admin@vendorgate.test", full_name: "Asha Admin" },
  { role: "reviewer", email: process.env.SEED_REVIEWER_EMAIL ?? "reviewer@vendorgate.test", full_name: "Priya Reviewer" },
  { role: "vendor", email: process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test", full_name: "Vikram Vendor" },
] as const;

export async function findUserByEmail(db: SupabaseClient, email: string) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
}

/** Create or update the three demo accounts. Returns profile ids by role. */
export async function seedUsers(supabase: SupabaseClient, password: string, log = console.log): Promise<Record<"admin" | "reviewer" | "vendor", string>> {
  const ids = {} as Record<"admin" | "reviewer" | "vendor", string>;
  for (const u of USERS) {
    const existing = await findUserByEmail(supabase, u.email);
    let id: string;
    if (existing) {
      const { error } = await supabase.auth.admin.updateUserById(existing.id, {
        password,
        email_confirm: true,
        app_metadata: { role: u.role },
        user_metadata: { full_name: u.full_name },
      });
      if (error) throw error;
      id = existing.id;
    } else {
      const { data, error } = await supabase.auth.admin.createUser({
        email: u.email,
        password,
        email_confirm: true,
        app_metadata: { role: u.role },
        user_metadata: { full_name: u.full_name },
      });
      if (error) throw error;
      id = data.user.id;
    }
    // Keep profile in sync (trigger only runs on insert). Demo reset also clears availability flags.
    const { error: pErr } = await supabase
      .from("profiles")
      .upsert({ id, role: u.role, full_name: u.full_name, email: u.email, is_out_of_office: false, mute_non_urgent: false }, { onConflict: "id" });
    if (pErr) throw pErr;
    ids[u.role] = id;
    log(`✓ ${u.role.padEnd(8)} ${u.email}`);
  }
  return ids;
}

/**
 * Config v1 + default settings. With `reset`, version 1 becomes the only active rules/checklist
 * version again (later admin edits stay in history, inactive) and settings return to defaults.
 */
export async function seedConfig(supabase: SupabaseClient, opts: { reset?: boolean } = {}, log = console.log) {
  const { data: rules } = await supabase.from("rules_config").select("version").eq("version", 1).maybeSingle();
  if (!rules) {
    const { error } = await supabase.from("rules_config").insert({ version: 1, data: DEFAULT_RULES, is_active: true });
    if (error) throw error;
    log("✓ rules_config v1");
  } else if (opts.reset) {
    await supabase.from("rules_config").update({ is_active: false }).neq("version", 1);
    const { error } = await supabase.from("rules_config").update({ data: DEFAULT_RULES, is_active: true }).eq("version", 1);
    if (error) throw error;
    log("✓ rules_config v1 active (defaults)");
  } else log("• rules_config v1 already present");

  const { data: cl } = await supabase.from("checklist_config").select("version").eq("version", 1).maybeSingle();
  if (!cl) {
    const { error } = await supabase.from("checklist_config").insert({ version: 1, items: DEFAULT_CHECKLIST, is_active: true });
    if (error) throw error;
    log("✓ checklist_config v1");
  } else if (opts.reset) {
    await supabase.from("checklist_config").update({ is_active: false }).neq("version", 1);
    const { error } = await supabase.from("checklist_config").update({ items: DEFAULT_CHECKLIST, is_active: true }).eq("version", 1);
    if (error) throw error;
    log("✓ checklist_config v1 active (defaults)");
  } else log("• checklist_config v1 already present");

  const rows = Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value }));
  const { error } = await supabase.from("settings").upsert(rows, { onConflict: "key" });
  if (error) throw error;
  log(`✓ settings (${rows.length} keys)`);
}
