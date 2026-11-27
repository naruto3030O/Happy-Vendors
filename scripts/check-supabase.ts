/**
 * Connectivity check: are the keys valid and are the migrations applied?
 * Never prints secrets. Usage: npm run check:supabase
 */
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";

config({ path: ".env.local" });

const TABLES = [
  "profiles", "vendors", "bank_accounts", "submissions", "documents", "runs", "notifications",
  "run_stages", "findings", "reviews", "messages", "rules_config", "checklist_config", "settings",
  "strategic_partners", "gst_registry_mock", "audit_log",
];

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });

  const { data: users, error: authErr } = await admin.auth.admin.listUsers({ perPage: 200 });
  console.log(`Service key:      ${authErr ? `✗ ${authErr.message}` : `✓ valid (${users.users.length} auth users)`}`);

  const { error: anonErr } = await anon.from("settings").select("key").limit(1);
  // A publishable key that works gets either rows or an RLS-empty result, not an auth error.
  console.log(`Publishable key:  ${anonErr && /api key|jwt|unauthor/i.test(anonErr.message) ? `✗ ${anonErr.message}` : "✓ valid"}`);

  const missing: string[] = [];
  for (const t of TABLES) {
    // Real GET (not HEAD): a HEAD on a missing table can come back without an error body.
    const { error } = await admin.from(t).select("*").limit(1);
    if (error) missing.push(`${t} (${error.code ?? ""} ${error.message})`);
  }
  console.log(missing.length ? `Tables:           ✗ ${missing.length}/${TABLES.length} missing\n  - ${missing.join("\n  - ")}` : `Tables:           ✓ all ${TABLES.length} present`);

  const { data: buckets } = await admin.storage.listBuckets();
  console.log(`Storage bucket:   ${buckets?.some((b) => b.id === "vendor-documents") ? "✓ vendor-documents" : "✗ vendor-documents missing"}`);

  const { data: profiles } = await admin.from("profiles").select("email, role");
  if (profiles?.length) console.log(`Profiles:         ${profiles.map((p) => `${p.role}=${p.email}`).join(", ")}`);
}

main().catch((e) => {
  console.error("✗", e?.message ?? e);
  process.exit(1);
});
