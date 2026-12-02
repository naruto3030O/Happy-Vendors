/**
 * Seeding building blocks shared by `npm run seed` and `npm run demo:reset`.
 * Roles are written to app_metadata (only the service role can set it); the
 * on_auth_user_created trigger copies it into public.profiles.
 */
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CHECKLIST, DEFAULT_RULES, DEFAULT_SETTINGS } from "../../src/lib/config/defaults";

export const USERS = [
  { key: "admin", role: "admin", email: process.env.SEED_ADMIN_EMAIL ?? "admin@vendorgate.test", full_name: "Asha Admin" },
  { key: "requester", role: "requester", email: process.env.SEED_REQUESTER_EMAIL ?? "requester@vendorgate.test", full_name: "Rohan Requester" },
  { key: "reviewer", role: "reviewer", email: process.env.SEED_REVIEWER_EMAIL ?? "reviewer@vendorgate.test", full_name: "Priya Reviewer" },
  { key: "vendor", role: "vendor", email: process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test", full_name: "Vikram Vendor" },
  // A second, empty demo supplier, so a second test case can run beside the first (demo:reset empties it).
  { key: "vendor2", role: "vendor", email: process.env.SEED_VENDOR2_EMAIL ?? "vendor2@vendorgate.test", full_name: "Neha Vendor" },
  // Owns the already-approved F1 (Sharma Traders) after demo:reset, so the demo vendor starts with no application.
  // Owns the MSME test vendor (F17, Kaveri Spices) after demo:reset. A reserved .example address: never emailed.
  { key: "msme", role: "vendor", email: process.env.SEED_MSME_VENDOR_EMAIL ?? "orders@kaverispices.example", full_name: "Lakshmi Narayan (Kaveri Spices)" },
  { key: "existing", role: "vendor", email: process.env.SEED_EXISTING_VENDOR_EMAIL ?? "sharma.traders@vendorgate.test", full_name: "Sharma Traders (existing supplier)" },
] as const;
export type SeedKey = (typeof USERS)[number]["key"];

export async function findUserByEmail(db: SupabaseClient, email: string) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
}

/** Create or update the demo accounts. Returns profile ids by key. */
export async function seedUsers(supabase: SupabaseClient, password: string, log = console.log): Promise<Record<SeedKey, string>> {
  const ids = {} as Record<SeedKey, string>;
  for (const u of USERS) {
    // Suppliers never have a usable password (they sign in by email link; the demo panel redeems a
    // one-time link). An unguessable random one replaces any password set earlier.
    const pw = u.role === "vendor" ? randomBytes(32).toString("base64url") : password;
    const existing = await findUserByEmail(supabase, u.email);
    let id: string;
    if (existing) {
      const { error } = await supabase.auth.admin.updateUserById(existing.id, {
        password: pw,
        email_confirm: true,
        app_metadata: { role: u.role },
        user_metadata: { full_name: u.full_name },
      });
      if (error) throw error;
      id = existing.id;
    } else {
      const { data, error } = await supabase.auth.admin.createUser({
        email: u.email,
        password: pw,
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
      .upsert({ id, role: u.role, full_name: u.full_name, email: u.email, is_out_of_office: false, mute_non_urgent: false, status: "active", deactivated_at: null, welcomed_at: new Date().toISOString() }, { onConflict: "id" });
    if (pErr) throw pErr;
    ids[u.key] = id;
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

  // Without `reset`, only missing settings are added: running the seed never overwrites what an
  // admin (or demo:reset, e.g. demo mode on) has set.
  const rows = Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value }));
  const { error } = await supabase.from("settings").upsert(rows, { onConflict: "key", ignoreDuplicates: !opts.reset });
  if (error) throw error;
  log(opts.reset ? `✓ settings reset to defaults (${rows.length} keys)` : `✓ settings: missing keys added, existing kept`);
}
