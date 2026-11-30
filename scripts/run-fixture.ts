/**
 * Run Section 18 fixtures end to end on the live database, without the UI.
 *   npm run run:fixture F1                 one fixture, real AI, every stage printed live
 *   npm run run:fixture all                every fixture in order, then a PASS/FAIL table
 *   npm run run:fixture F4 -- --ai=recorded   replay the recorded AI reading (no API requests)
 *   npm run run:fixture F3b -- --reset-only   just remove earlier copies (e.g. before a browser test)
 *
 * Earlier copies of the same fixture — and of other fixtures for the same company (e.g. the Bharat
 * Logistics variants) — are removed first, so duplicate detection (E12) doesn't fire between them.
 * Fixtures that need an approved F1 (E3, E12) approve it first (recorded AI, if it isn't there).
 * AI requests are paced by the provider's per-model limiter (free tier: 5/min per model). If the daily
 * free-tier quota runs out mid-way, the remaining AI fixtures are reported as SKIP, not FAIL.
 */
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { retryingFetch } from "../src/lib/supabase/retry-fetch";
import { FIXTURES, getFixture, groupOf, type Fixture } from "../fixtures/definitions";
import { resetFixtures, runFixture, type AiMode, type FixtureOutcome, type RunnerOptions } from "../fixtures/runner";
import { seedReferenceData } from "../fixtures/seed-reference";
import type { PipelineEvent } from "../src/lib/pipeline/types";

const C = { reset: "\x1b[0m", dim: "\x1b[2m", bold: "\x1b[1m", green: "\x1b[32m", yellow: "\x1b[33m", red: "\x1b[31m", cyan: "\x1b[36m", grey: "\x1b[90m" };
const ICON: Record<string, string> = { passed: `${C.green}✔${C.reset}`, warning: `${C.yellow}▲${C.reset}`, failed: `${C.red}✖${C.reset}`, skipped: `${C.grey}–${C.reset}` };
const SEV: Record<string, string> = { info: C.grey, fixable: C.yellow, review: C.cyan, blocker: C.red };

function need(name: string) {
  const v = process.env[name];
  if (!v) {
    console.error(`✗ Missing ${name} in .env.local`);
    process.exit(1);
  }
  return v;
}

const printStages = (e: PipelineEvent) => {
  if (e.type !== "stage_end") return;
  console.log(`${String(e.order).padStart(2)}. ${ICON[e.status] ?? e.status} ${e.label.padEnd(26)} ${C.dim}${String(e.durationMs).padStart(6)} ms${C.reset}  ${e.summary}`);
  for (const f of e.findings) console.log(`      ${SEV[f.severity]}${f.severity.toUpperCase().padEnd(7)}${C.reset} ${f.check_code}: ${f.internal_message.slice(0, 160)}`);
};

type Verdict = "PASS" | "FAIL" | "SKIP";
function verdict(o: FixtureOutcome): Verdict {
  if (o.ok) return "PASS";
  return o.steps.some((s) => s.check.aiUnavailable) ? "SKIP" : "FAIL";
}

async function printDetail(o: FixtureOutcome, db: RunnerOptions["db"]) {
  for (const s of o.steps) {
    const a = s.check.actual;
    console.log(`\n${C.bold}${s.step === "resubmit" ? "After resubmission" : "Decision"}:${C.reset} ${a.decision}   ${C.bold}AI recommendation:${C.reset} ${a.recommendation}   ${C.dim}(${(s.durationMs / 1000).toFixed(1)} s)${C.reset}`);
    if (s.note) console.log(`  ${C.dim}${s.note}${C.reset}`);
    const { data: d } = await db.from("run_stages").select("output").eq("run_id", s.runId).eq("key", "decision").single();
    const out = (d?.output ?? {}) as { reasons?: string[]; assignedTo?: { full_name?: string } | null; dueAt?: string | null };
    for (const r of out.reasons ?? []) console.log(`  ${C.dim}${r}${C.reset}`);
    if (out.assignedTo) console.log(`  ${C.dim}Assigned to ${out.assignedTo.full_name}, due ${out.dueAt}${C.reset}`);
    if (a.portalSubject) {
      console.log(`${C.bold}Vendor sees:${C.reset} ${a.portalSubject}`);
      if (a.fixItems.length) a.fixItems.forEach((i, n) => console.log(`  ${n + 1}. ${i}`));
      else console.log(`  ${C.dim}${(a.portalBody ?? "").replace(/\n/g, "\n  ")}${C.reset}`);
    }
    console.log(`${C.dim}Open (reviewer/admin): http://localhost:3000/reviewer/runs/${s.runId}${C.reset}`);
  }
  const v = verdict(o);
  const exp = (f: Fixture) => `${f.expect.decision}/${f.expect.recommendation}${f.resubmit ? ` → ${f.resubmit.expect.decision}/${f.resubmit.expect.recommendation}` : ""}`;
  console.log(`\n${v === "PASS" ? C.green : v === "SKIP" ? C.yellow : C.red}${C.bold}${v}${C.reset} — expected ${exp(o.fixture)}`);
  for (const s of o.steps) for (const p of s.check.problems) console.log(`  ${C.red}• [${s.step}] ${p}${C.reset}`);
  if (v === "SKIP") console.log(`  ${C.yellow}The AI was unavailable (free-tier quota?). Try again later, or use --ai=recorded.${C.reset}`);
  if (o.steps.some((s) => s.check.problems.some((p) => p.includes("risk flag")))) console.log(`  ${C.yellow}Hint: apply supabase/migrations/20261128000400_risk_flags.sql${C.reset}`);
}

/**
 * The supplier account for a fixture. F1 and F17 use the accounts demo:reset gives them (the existing
 * supplier, the MSME supplier); every other fixture gets fN@fixtures.vendorgate.test, created on first
 * use with the vendor role and an unguessable password (suppliers sign in by email link). `.test`
 * addresses are never emailed.
 */
function fixtureOwners(db: SupabaseClient) {
  const cache = new Map<string, string>();
  const named: Record<string, { email: string; name: string }> = {
    F1: { email: process.env.SEED_EXISTING_VENDOR_EMAIL ?? "sharma.traders@vendorgate.test", name: "Sharma Traders (existing supplier)" },
    F17: { email: process.env.SEED_MSME_VENDOR_EMAIL ?? "orders@kaverispices.example", name: "Lakshmi Narayan (Kaveri Spices)" },
  };
  return async (id: string): Promise<string> => {
    const hit = cache.get(id);
    if (hit) return hit;
    const fx = getFixture(id);
    const who = named[fx.id] ?? { email: `${fx.id.toLowerCase()}@fixtures.vendorgate.test`, name: `${fx.form.legal_name} (fixture ${fx.id})` };
    const { data: p } = await db.from("profiles").select("id, role").eq("email", who.email).maybeSingle();
    let ownerId = p?.id as string | undefined;
    if (p && p.role !== "vendor") throw new Error(`${who.email} exists but is not a supplier account.`);
    if (!ownerId) {
      const { data, error } = await db.auth.admin.createUser({
        email: who.email,
        password: randomBytes(32).toString("base64url"),
        email_confirm: true,
        app_metadata: { role: "vendor" },
        user_metadata: { full_name: who.name },
      });
      if (error || !data.user) throw new Error(`Could not create the fixture account ${who.email}: ${error?.message}`);
      ownerId = data.user.id;
      await db.from("profiles").upsert({ id: ownerId, role: "vendor", full_name: who.name, email: who.email, status: "active" }, { onConflict: "id" });
    }
    cache.set(id, ownerId);
    return ownerId;
  };
}

async function main() {
  const args = process.argv.slice(2);
  const target = args.find((a) => !a.startsWith("--"));
  if (!target) {
    console.error(`Usage: npm run run:fixture <${FIXTURES.map((f) => f.id).join("|")}|all> [-- --ai=recorded] [-- --reset-only]`);
    process.exit(1);
  }
  const ai: AiMode = args.includes("--ai=recorded") ? "recorded" : "real";
  const db = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false }, global: { fetch: retryingFetch() } });
  need("BANK_ENCRYPTION_KEY");
  if (ai === "real") need("GEMINI_API_KEY");
  await seedReferenceData(db);

  const vendorEmail = process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test";
  const { data: reviewer } = await db.from("profiles").select("id").eq("role", "reviewer").limit(1).maybeSingle();
  if (!reviewer) throw new Error(`Seeded accounts not found — run "npm run seed" (or "npm run demo:reset") first.`);
  // Each fixture company gets its own supplier account (f2@fixtures.vendorgate.test, …), so the demo
  // supplier stays clean and clearing its test applications can never remove a fixture.
  const ownerFor = fixtureOwners(db);
  const base: RunnerOptions = { db, ownerId: await ownerFor("F1"), ownerFor, reviewerId: reviewer.id, ai, log: (l) => console.log(`${C.dim}${l}${C.reset}`) };

  if (args.includes("--reset-only")) {
    const fx = getFixture(target);
    const n = await resetFixtures(db, groupOf(fx).map((x) => x.id));
    console.log(`Removed ${n} earlier fixture vendor(s). ${vendorEmail} can now submit ${fx.id} from the browser.`);
    return;
  }

  if (target.toLowerCase() !== "all") {
    const fx = getFixture(target);
    console.log(`\n${C.bold}Fixture ${fx.id}${C.reset}${fx.edgeCase ? ` (${fx.edgeCase})` : ""} — ${fx.title}   ${C.dim}AI: ${ai}${fx.ai === "down" ? " (simulated outage)" : ""}${C.reset}\n`);
    const out = await runFixture(fx, { ...base, onEvent: printStages });
    await printDetail(out, db);
    process.exitCode = verdict(out) === "FAIL" ? 2 : 0;
    return;
  }

  // ── all
  console.log(`\n${C.bold}Running all ${FIXTURES.length} fixtures${C.reset} ${C.dim}(AI: ${ai}; requests paced per model)${C.reset}\n`);
  const t0 = Date.now();
  const outcomes: FixtureOutcome[] = [];
  const errors: { id: string; edge: string; message: string }[] = [];
  for (const fx of FIXTURES) {
    process.stdout.write(`${C.dim}${fx.id.padEnd(4)} ${fx.title.slice(0, 70)}…${C.reset}`);
    let out: FixtureOutcome;
    try {
      out = await runFixture(fx, { ...base, log: undefined });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.log(` ${C.red}ERROR ${message}${C.reset}`);
      errors.push({ id: fx.id, edge: fx.edgeCase ?? "", message }); // counted as a failure below
      continue;
    }
    outcomes.push(out);
    const v = verdict(out);
    console.log(` ${v === "PASS" ? C.green : v === "SKIP" ? C.yellow : C.red}${v}${C.reset} ${C.dim}${out.steps.map((s) => `${(s.durationMs / 1000).toFixed(1)} s`).join(" + ")}${C.reset}`);
  }

  const rows = outcomes.flatMap((o) =>
    o.steps.map((s, i) => {
      const e = i === 0 ? o.fixture.expect : o.fixture.resubmit!.expect;
      return {
        fixture: i === 0 ? o.fixture.id : `  ↳ resubmit`,
        edge: i === 0 ? (o.fixture.edgeCase ?? "") : "",
        expected: `${e.decision} / ${e.recommendation}`,
        actual: `${s.check.actual.decision} / ${s.check.actual.recommendation}`,
        time: `${(s.durationMs / 1000).toFixed(1)} s`,
        result: s.check.ok ? "PASS" : s.check.aiUnavailable ? "SKIP" : "FAIL",
        why: s.check.problems.join("; "),
      };
    }),
  );
  for (const e of errors) rows.push({ fixture: e.id, edge: e.edge, expected: "", actual: "(run aborted)", time: "", result: "FAIL", why: e.message });
  const w = { fixture: 12, edge: 9, expected: 28, actual: 28, time: 8 };
  console.log(`\n${C.bold}${"fixture".padEnd(w.fixture)} ${"edge".padEnd(w.edge)} ${"expected".padEnd(w.expected)} ${"actual".padEnd(w.actual)} ${"time".padEnd(w.time)} result${C.reset}`);
  for (const r of rows) {
    const col = r.result === "PASS" ? C.green : r.result === "SKIP" ? C.yellow : C.red;
    console.log(`${r.fixture.padEnd(w.fixture)} ${r.edge.padEnd(w.edge)} ${r.expected.padEnd(w.expected)} ${r.actual.padEnd(w.actual)} ${r.time.padEnd(w.time)} ${col}${r.result}${C.reset}${r.why ? `  ${C.dim}${r.why.slice(0, 140)}${C.reset}` : ""}`);
  }
  const n = (v: string) => rows.filter((r) => r.result === v).length;
  console.log(`\n${n("PASS")} passed, ${n("FAIL")} failed, ${n("SKIP")} skipped (AI unavailable) · ${((Date.now() - t0) / 1000).toFixed(0)} s total`);
  if (n("SKIP")) console.log(`${C.yellow}Skipped runs hit the AI quota. Re-run later, or use --ai=recorded to check the rules without the AI.${C.reset}`);
  process.exitCode = n("FAIL") ? 2 : 0;
}

main()
  .catch((e) => {
    console.error(`\n✗ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100));
