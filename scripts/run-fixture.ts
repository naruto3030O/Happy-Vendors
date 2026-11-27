/**
 * Run a Section 18 fixture end to end without the UI.
 *   npm run run:fixture F1            (resets any earlier copy of this fixture vendor first)
 *   npm run run:fixture F1 -- --keep  (keep earlier copies — e.g. to test duplicate detection later)
 *   npm run run:fixture F1 -- --reset-only  (just remove earlier copies, e.g. before testing in the browser)
 *
 * Uses the service role (local dev only). Owner = the seeded demo vendor account.
 * Exit code 0 when the decision/recommendation match the fixture's expectation.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { getFixture, initialDocuments } from "../fixtures/definitions";
import { seedReferenceData } from "../fixtures/seed-reference";
import { createRun, runPipeline } from "../src/lib/pipeline/orchestrator";
import type { PipelineEvent } from "../src/lib/pipeline/types";
import { createSubmission, type Slot } from "../src/lib/submissions/service";

const C = { reset: "\x1b[0m", dim: "\x1b[2m", bold: "\x1b[1m", green: "\x1b[32m", yellow: "\x1b[33m", red: "\x1b[31m", cyan: "\x1b[36m", grey: "\x1b[90m" };
const ICON: Record<string, string> = { passed: `${C.green}✔${C.reset}`, warning: `${C.yellow}▲${C.reset}`, failed: `${C.red}✖${C.reset}`, skipped: `${C.grey}–${C.reset}` };
const SEV: Record<string, string> = { info: C.grey, fixable: C.yellow, review: C.cyan, blocker: C.red };
const MIME: Record<string, string> = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

function need(name: string) {
  const v = process.env[name];
  if (!v) {
    console.error(`✗ Missing ${name} in .env.local`);
    process.exit(1);
  }
  return v;
}

async function main() {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) {
    console.error("Usage: npm run run:fixture F1");
    process.exit(1);
  }
  const keep = args.includes("--keep");
  const resetOnly = args.includes("--reset-only");
  const fx = getFixture(id);
  const db = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  need("GEMINI_API_KEY");
  need("BANK_ENCRYPTION_KEY");

  console.log(`\n${C.bold}Fixture ${fx.id}${C.reset} — ${fx.title}`);
  if (fx.wiredInPhase > 3) console.log(`${C.yellow}Note: ${fx.id} is fully wired in Phase ${fx.wiredInPhase}; running it anyway.${C.reset}`);

  await seedReferenceData(db);

  const vendorEmail = process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test";
  const { data: owner } = await db.from("profiles").select("id").eq("email", vendorEmail).maybeSingle();
  if (!owner) throw new Error(`Seeded vendor ${vendorEmail} not found — run "npm run seed" first.`);

  if (!keep) {
    // Remove earlier copies of THIS fixture (same owner + GSTIN) so duplicate checks don't fire.
    const { data: old } = await db.from("vendors").select("id").eq("owner_profile_id", owner.id).eq("gstin", fx.form.gstin);
    for (const v of old ?? []) {
      const { data: subs } = await db.from("submissions").select("id").eq("vendor_id", v.id);
      for (const s of subs ?? []) {
        const prefix = `${owner.id}/${s.id}`;
        const { data: objs } = await db.storage.from("vendor-documents").list(prefix);
        if (objs?.length) await db.storage.from("vendor-documents").remove(objs.map((o) => `${prefix}/${o.name}`));
      }
      await db.from("vendors").delete().eq("id", v.id);
    }
    if (old?.length) console.log(`${C.dim}Reset: removed ${old.length} earlier copy(ies) of ${fx.id}.${C.reset}`);
  }
  if (resetOnly) {
    console.log(`Reset done. ${vendorEmail} can now submit ${fx.id} from the browser.`);
    process.exit(0);
  }

  const files = await Promise.all(
    initialDocuments(fx).map(async (d) => {
      const p = path.join("fixtures", fx.id, d.file);
      return { slot: d.slot as Slot, fileName: path.basename(p), bytes: new Uint8Array(await fs.readFile(p)), contentType: MIME[path.extname(p)] ?? "application/octet-stream" };
    }),
  );
  console.log(`${C.dim}Submitting ${fx.form.legal_name} with ${files.length} documents: ${files.map((f) => f.slot).join(", ")}${C.reset}`);
  const { submissionId, vendorId } = await createSubmission(db, { ownerProfileId: owner.id, form: fx.form, files });
  const { runId } = await createRun(db, { submissionId, trigger: "submit", idempotencyKey: `fixture-${fx.id}-${Date.now()}` });
  console.log(`${C.dim}Run ${runId}${C.reset}\n`);

  const onEvent = (e: PipelineEvent) => {
    if (e.type === "stage_end") {
      const n = String(e.order).padStart(2);
      console.log(`${n}. ${ICON[e.status] ?? e.status} ${e.label.padEnd(26)} ${C.dim}${String(e.durationMs).padStart(6)} ms${C.reset}  ${e.summary}`);
      for (const f of e.findings) {
        console.log(`      ${SEV[f.severity]}${f.severity.toUpperCase().padEnd(7)}${C.reset} ${f.check_code}: ${f.internal_message.slice(0, 160)}`);
      }
    }
  };
  const result = await runPipeline(db, runId, { onEvent });

  const { data: msg } = await db.from("messages").select("subject, body").eq("run_id", runId).eq("channel", "portal").maybeSingle();
  const decisionStage = await db.from("run_stages").select("output").eq("run_id", runId).eq("key", "decision").single();
  const out = (decisionStage.data?.output ?? {}) as { recommendation?: string; reasons?: string[]; assignedTo?: { full_name?: string } | null; dueAt?: string | null };

  console.log(`\n${C.bold}Decision:${C.reset} ${result.decision}   ${C.bold}AI recommendation:${C.reset} ${result.recommendation}   ${C.dim}(${(result.durationMs / 1000).toFixed(1)} s)${C.reset}`);
  for (const r of out.reasons ?? []) console.log(`  ${C.dim}${r}${C.reset}`);
  if (out.assignedTo) console.log(`  ${C.dim}Assigned to ${out.assignedTo.full_name}, due ${out.dueAt}${C.reset}`);
  if (msg) console.log(`\n${C.bold}Vendor sees:${C.reset} ${msg.subject}\n  ${C.dim}${msg.body.replace(/\n/g, "\n  ")}${C.reset}`);
  console.log(`\nOpen in the app (as reviewer/admin): http://localhost:3000/reviewer/runs/${runId}`);
  console.log(`${C.dim}vendor ${vendorId} · submission ${submissionId}${C.reset}`);

  const ok = result.decision === fx.expectedDecision && (!fx.expectedRecommendation || result.recommendation === fx.expectedRecommendation);
  console.log(
    ok
      ? `\n${C.green}${C.bold}PASS${C.reset} — expected ${fx.expectedDecision}${fx.expectedRecommendation ? ` / ${fx.expectedRecommendation}` : ""}`
      : `\n${C.red}${C.bold}FAIL${C.reset} — expected ${fx.expectedDecision}${fx.expectedRecommendation ? ` / ${fx.expectedRecommendation}` : ""}, got ${result.decision} / ${result.recommendation}`,
  );
  process.exit(ok ? 0 : 2);
}

main().catch((e) => {
  console.error(`\n✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
