/**
 * Seed: one vendor, one reviewer, one admin + default config v1, settings,
 * the simulated GST registry and strategic partners (Section 18).
 * Idempotent: safe to run repeatedly. Usage: npm run seed
 * (To also wipe all applications and put F1 back as an approved vendor: npm run demo:reset)
 */
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { retryingFetch } from "../src/lib/supabase/retry-fetch";
import { seedReferenceData } from "../fixtures/seed-reference";
import { seedConfig, seedUsers } from "./lib/seed-core";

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

const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: retryingFetch() } });

async function main() {
  console.log(`Seeding ${new URL(url).host} …`);
  await seedUsers(supabase, password);
  await seedConfig(supabase);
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
