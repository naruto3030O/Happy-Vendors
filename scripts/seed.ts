/**
 * Seed: one vendor, one reviewer, one admin + default config v1, settings,
 * the simulated GST registry and strategic partners (Section 18).
 * Idempotent: safe to run repeatedly. Usage: npm run seed
 *
 * Roles are written to app_metadata (only the service role can set it); the
 * on_auth_user_created trigger copies it into public.profiles.
 */
import { config } from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CHECKLIST, DEFAULT_RULES, DEFAULT_SETTINGS } from "../src/lib/config/defaults";
import { seedReferenceData } from "../fixtures/seed-reference";

config({ path: ".env.local" });

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`✗ Missing ${name} in .env.local`);
    process.exit(1);
  }
  return v;
}

const url = need("NEXT_PUBLIC_SUPABASE_URL");
const serviceKey = need("SUPABASE_SERVICE_ROLE_KEY");
const password = need("SEED_DEMO_PASSWORD");
if (password.length < 10) {
  console.error("✗ SEED_DEMO_PASSWORD must be at least 10 characters.");
  process.exit(1);
}

const USERS = [
  { role: "admin", email: process.env.SEED_ADMIN_EMAIL ?? "admin@vendorgate.test", full_name: "Asha Admin" },
  { role: "reviewer", email: process.env.SEED_REVIEWER_EMAIL ?? "reviewer@vendorgate.test", full_name: "Priya Reviewer" },
  { role: "vendor", email: process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test", full_name: "Vikram Vendor" },
] as const;

const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function findUserByEmail(db: SupabaseClient, email: string) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
}

async function seedUsers() {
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
    // Keep profile in sync (trigger only runs on insert).
    const { error: pErr } = await supabase
      .from("profiles")
      .upsert({ id, role: u.role, full_name: u.full_name, email: u.email }, { onConflict: "id" });
    if (pErr) throw pErr;
    console.log(`✓ ${u.role.padEnd(8)} ${u.email}`);
  }
}

async function seedConfig() {
  const { data: rules } = await supabase.from("rules_config").select("version").eq("version", 1).maybeSingle();
  if (!rules) {
    const { error } = await supabase.from("rules_config").insert({ version: 1, data: DEFAULT_RULES, is_active: true });
    if (error) throw error;
    console.log("✓ rules_config v1");
  } else console.log("• rules_config v1 already present");

  const { data: cl } = await supabase.from("checklist_config").select("version").eq("version", 1).maybeSingle();
  if (!cl) {
    const { error } = await supabase.from("checklist_config").insert({ version: 1, items: DEFAULT_CHECKLIST, is_active: true });
    if (error) throw error;
    console.log("✓ checklist_config v1");
  } else console.log("• checklist_config v1 already present");

  const rows = Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value }));
  const { error } = await supabase.from("settings").upsert(rows, { onConflict: "key" });
  if (error) throw error;
  console.log(`✓ settings (${rows.length} keys)`);
}

async function main() {
  console.log(`Seeding ${new URL(url).host} …`);
  await seedUsers();
  await seedConfig();
  const ref = await seedReferenceData(supabase);
  console.log(`✓ gst_registry_mock (${ref.registry} GSTINs, simulated) + strategic_partners (${ref.partners})`);
  console.log("Done.");
}

main().catch((e) => {
  console.error("✗ Seed failed:", e?.message ?? e);
  if (String(e?.message ?? "").includes("relation") || e?.code === "42P01" || e?.code === "PGRST205") {
    console.error("  → Have you applied the migrations in supabase/migrations yet?");
  }
  process.exit(1);
});
