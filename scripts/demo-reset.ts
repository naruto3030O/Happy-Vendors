/**
 * Reset the live database to the Section 18 demo state. Run before every demo.
 *   npm run demo:reset
 *
 *  1. Deletes every vendor application (cascades to bank accounts, submissions, documents, runs,
 *     stages, findings, reviews, messages, notifications, risk flags) and every stored document.
 *  2. Re-seeds the demo accounts, config v1 (active), default settings with demo mode ON, the
 *     simulated GST registry and the strategic-partner list.
 *  3. Submits F1 (Sharma Traders) through the real pipeline using the RECORDED AI reading (no API
 *     requests) and approves it as the demo reviewer — so E3 (same bank account) and E12 (same GSTIN)
 *     have an existing approved vendor to collide with.
 * The audit log is append-only by design and is not cleared; the reset itself is logged.
 */
import { createClient } from "@supabase/supabase-js";
import { retryingFetch } from "../src/lib/supabase/retry-fetch";
import { ensureF1Approved, runFixture } from "../fixtures/runner";
import { getFixture } from "../fixtures/definitions";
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
  // Vendor invites and unused one-time staff links (invites / password resets) go too.
  await db.from("vendor_invites").delete().not("id", "is", null);
  await db.from("auth_tokens").delete().not("id", "is", null);
  console.log("✓ removed vendor invites and pending staff links");
  // Leftover accounts from smoke tests (smoke-<n>@…, uitest.*@…) are not demo accounts.
  const { data: leftovers } = await db.from("profiles").select("id, email").or("email.like.smoke-%,email.like.uitest.%");
  for (const u of leftovers ?? []) {
    await db.from("vendors").delete().eq("owner_profile_id", u.id);
    await db.auth.admin.deleteUser(u.id);
  }
  if (leftovers?.length) console.log(`✓ removed ${leftovers.length} leftover test account(s)`);

  // 2. Accounts, config, reference data.
  const ids = await seedUsers(db, password);
  await seedConfig(db, { reset: true });
  // Demo mode on: the sign-in pages show one-click demo accounts (no email needed during the demo).
  const { error: dmErr } = await db.from("settings").upsert({ key: "demo_mode", value: true }, { onConflict: "key" });
  if (dmErr) throw new Error(`Could not turn on demo mode: ${dmErr.message}`);
  console.log("✓ demo mode on (one-click demo accounts on / and /staff)");
  const ref = await seedReferenceData(db);
  console.log(`✓ gst_registry_mock (${ref.registry} GSTINs, simulated) + strategic_partners (${ref.partners})`);

  // 3. F1 approved.
  const f1 = await ensureF1Approved({ db, ownerId: ids.existing, reviewerId: ids.reviewer, ai: "recorded", log: (l) => console.log(`✓ ${l}`) });

  // 4. The MSME test vendor (F17): invited by the demo requester, urgent, verified micro enterprise —
  //    an open case at the top of the review queue (recorded AI, no API requests).
  const f17 = await runFixture(getFixture("F17"), { db, ownerId: ids.msme, reviewerId: ids.reviewer, requesterId: ids.requester, ai: "recorded" });
  const s = f17.steps[0];
  console.log(`✓ F17 Kaveri Spices (invited by Rohan Requester, verified micro-MSME) → ${s.check.actual.decision}, priority ${s.check.actual.priority?.score}/100 ${s.check.actual.priority?.tier}`);
  await db.from("audit_log").insert({ actor_id: null, actor_role: "system", action: "demo.reset", entity: "database", entity_id: null, after: { f1_vendor: f1.vendorId, f17_vendor: s.vendorId } });

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)} s. State: F1 Sharma Traders approved; F17 Kaveri Spices waiting for review (invited, urgent, MSME).`);
  console.log("The demo vendor has no application yet: sign in from the Demo accounts panel on http://localhost:3000/ to apply.");
  console.log("Next: npm run run:fixture F2   (or: npm run run:fixture all)");
}

main().catch((e) => {
  console.error("✗ Demo reset failed:", e?.message ?? e);
  process.exit(1);
});
