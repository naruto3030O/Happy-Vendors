/**
 * Reset the live database to the Section 18 demo state. Run before every demo.
 *   npm run demo:reset
 *
 *  1. Deletes every vendor application (cascades to bank accounts, submissions, documents, runs,
 *     stages, findings, reviews, messages, notifications, risk flags) and every stored document.
 *  2. Re-seeds the demo accounts, config v1 (active), default settings, the simulated GST registry
 *     and the strategic-partner list.
 *  3. Submits F1 (Sharma Traders) through the real pipeline using the RECORDED AI reading (no API
 *     requests) and approves it as the demo reviewer — so E3 (same bank account) and E12 (same GSTIN)
 *     have an existing approved vendor to collide with.
 * The audit log is append-only by design and is not cleared; the reset itself is logged.
 */
import { createClient } from "@supabase/supabase-js";
import { retryingFetch } from "../src/lib/supabase/retry-fetch";
import { ensureF1Approved } from "../fixtures/runner";
import { seedReferenceData } from "../fixtures/seed-reference";
import { BUCKET } from "../src/lib/pipeline/stages/util";
import { seedConfig, seedUsers } from "./lib/seed-core";

function need(name: string) {
  const v = process.env[name];
  if (!v) {
    console.error(`✗ Missing ${name} in .env.local`);
    process.exit(1);
  }
  return v;
}

async function main() {
  const url = need("NEXT_PUBLIC_SUPABASE_URL");
  const db = createClient(url, need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: retryingFetch() } });
  need("BANK_ENCRYPTION_KEY");
  const password = need("SEED_DEMO_PASSWORD");
  const t0 = Date.now();
  console.log(`Resetting ${new URL(url).host} to the Section 18 demo state…\n`);

  // 1. Applications and files.
  const { count } = await db.from("vendors").select("id", { count: "exact", head: true });
  const { error: delErr } = await db.from("vendors").delete().not("id", "is", null);
  if (delErr) throw new Error(`Could not delete vendors: ${delErr.message}`);
  let files = 0;
  const { data: owners } = await db.storage.from(BUCKET).list("", { limit: 1000 });
  for (const o of owners ?? []) {
    const { data: subs } = await db.storage.from(BUCKET).list(o.name, { limit: 1000 });
    for (const s of subs ?? []) {
      const { data: objs } = await db.storage.from(BUCKET).list(`${o.name}/${s.name}`, { limit: 1000 });
      if (objs?.length) {
        await db.storage.from(BUCKET).remove(objs.map((x) => `${o.name}/${s.name}/${x.name}`));
        files += objs.length;
      }
    }
  }
  console.log(`✓ removed ${count ?? 0} vendor application(s) and ${files} stored document(s)`);

  // 2. Accounts, config, reference data.
  const ids = await seedUsers(db, password);
  await seedConfig(db, { reset: true });
  const ref = await seedReferenceData(db);
  console.log(`✓ gst_registry_mock (${ref.registry} GSTINs, simulated) + strategic_partners (${ref.partners})`);

  // 3. F1 approved.
  const f1 = await ensureF1Approved({ db, ownerId: ids.vendor, reviewerId: ids.reviewer, ai: "recorded", log: (l) => console.log(`✓ ${l}`) });
  await db.from("audit_log").insert({ actor_id: null, actor_role: "system", action: "demo.reset", entity: "database", entity_id: null, after: { f1_vendor: f1.vendorId } });

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)} s. State: no applications except F1 Sharma Traders (approved).`);
  console.log("Next: npm run run:fixture F2   (or: npm run run:fixture all)");
}

main().catch((e) => {
  console.error("✗ Demo reset failed:", e?.message ?? e);
  process.exit(1);
});
