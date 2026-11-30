/**
 * Live check that Supabase Realtime respects RLS (Phase 4).  npm run test:realtime
 *
 * Signs in as the seeded reviewer and vendor (publishable key + password, like the browser),
 * subscribes both to runs / run_stages / findings, then (service role) writes to two temporary
 * runs: one owned by the vendor, one owned by someone else. Expected:
 *   reviewer → hears runs, run_stages and findings for both runs
 *   vendor   → hears ONLY the runs row of their own run (no stages, no findings, not the other run)
 * Temporary rows are deleted afterwards.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const password = process.env.SEED_DEMO_PASSWORD!;

type Heard = { table: string; runId: string; event: string };

/** Staff sign in with their password; suppliers have none (Assumption 33), so they redeem a one-time email-link token. */
async function signIn(c: SupabaseClient, email: string, role: string) {
  if (role !== "vendor") return (await c.auth.signInWithPassword({ email, password })).error;
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error) return error;
  return (await c.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" })).error;
}

async function listener(email: string, role: string) {
  const c = createClient(url, anonKey, { auth: { persistSession: false } });
  const error = await signIn(c, email, role);
  if (error) throw new Error(`${email}: ${error.message}`);
  const t0 = Date.now();
  const heard: Heard[] = [];
  const ch = c.channel(`rt-test-${email}`);
  for (const table of ["runs", "run_stages", "findings"]) {
    ch.on("postgres_changes", { event: "*", schema: "public", table }, (p) => {
      const row = (p.new ?? {}) as { id?: string; run_id?: string };
      heard.push({ table, runId: table === "runs" ? (row.id ?? "?") : (row.run_id ?? "?"), event: p.eventType });
    });
  }
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${email}: subscribe timed out`)), 15000);
    ch.subscribe((status, err) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(t);
        console.log(`  ${email} subscribed in ${Date.now() - t0} ms`);
        resolve();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        clearTimeout(t);
        reject(new Error(`${email}: ${status} ${err?.message ?? ""}`));
      }
    });
  });
  return { c, heard };
}

async function tempRun(ownerId: string, label: string) {
  const { data: v, error } = await admin.from("vendors").insert({ owner_profile_id: ownerId, legal_name: `RT TEST ${label}`, status: "draft" }).select("id").single();
  if (error) throw error;
  const { data: s } = await admin.from("submissions").insert({ vendor_id: v.id, version: 1, form_data: {} }).select("id").single();
  const { data: r } = await admin.from("runs").insert({ submission_id: s!.id, status: "queued" }).select("id").single();
  return { vendorId: v.id, runId: r!.id as string };
}

async function main() {
  const profiles = await admin.from("profiles").select("id, email, role");
  const byRole = (role: string) => profiles.data?.find((p) => p.role === role);
  // The demo supplier specifically (fixture companies have their own supplier accounts).
  const demoVendorEmail = (process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test").toLowerCase();
  const vendorP = profiles.data?.find((p) => p.email?.toLowerCase() === demoVendorEmail), reviewerP = byRole("reviewer"), adminP = byRole("admin");
  if (!vendorP || !reviewerP || !adminP) throw new Error("Run npm run seed first");

  const reviewer = await listener(reviewerP.email, "reviewer");
  const vendor = await listener(vendorP.email, "vendor");
  console.log("✓ reviewer and vendor subscribed");

  const own = await tempRun(vendorP.id, "vendor-owned");
  const other = await tempRun(adminP.id, "someone-else");
  try {
    for (const t of [own, other]) {
      await admin.from("run_stages").insert({ run_id: t.runId, order: 1, key: "intake", label: "Intake", status: "running" });
      await admin.from("run_stages").update({ status: "passed", summary: "rt test" }).eq("run_id", t.runId).eq("key", "intake");
      await admin.from("findings").insert({ run_id: t.runId, stage_key: "risk", check_code: "DUPLICATE_BANK_ACCOUNT", severity: "blocker", internal_message: "secret internal reasoning", vendor_message: "" });
      await admin.from("runs").update({ status: "running" }).eq("id", t.runId);
    }
    await new Promise((r) => setTimeout(r, 4000));

    const count = (h: Heard[], table: string, runId: string) => h.filter((x) => x.table === table && x.runId === runId).length;
    const checks: [string, boolean][] = [
      ["reviewer hears run_stages", count(reviewer.heard, "run_stages", own.runId) >= 2 && count(reviewer.heard, "run_stages", other.runId) >= 2],
      ["reviewer hears findings", count(reviewer.heard, "findings", own.runId) >= 1],
      ["reviewer hears runs", count(reviewer.heard, "runs", own.runId) >= 1 && count(reviewer.heard, "runs", other.runId) >= 1],
      ["vendor hears their OWN run", count(vendor.heard, "runs", own.runId) >= 1],
      ["vendor does NOT hear another vendor's run", count(vendor.heard, "runs", other.runId) === 0],
      ["vendor receives NO run_stages events", vendor.heard.filter((x) => x.table === "run_stages").length === 0],
      ["vendor receives NO findings events", vendor.heard.filter((x) => x.table === "findings").length === 0],
    ];
    let failed = 0;
    for (const [name, ok] of checks) {
      if (!ok) failed++;
      console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
    }
    console.log(`\nreviewer heard ${reviewer.heard.length} events, vendor heard ${vendor.heard.length}`);
    if (!checks[1][1]) console.log("hint: 'findings' not published yet? Apply supabase/migrations/20261128000300_realtime.sql");
    process.exitCode = failed ? 1 : 0;
  } finally {
    await admin.from("vendors").delete().in("id", [own.vendorId, other.vendorId]);
    await reviewer.c.removeAllChannels();
    await vendor.c.removeAllChannels();
  }
}

main()
  .catch((e) => {
    console.error("✗", e.message ?? e);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 200));
