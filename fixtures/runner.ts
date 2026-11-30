/**
 * Runs a Section 18 fixture through the REAL submission service + 14-stage pipeline, then checks the
 * result against the fixture's expectation. Shared by:
 *   • npm run run:fixture <ID|all>   (live Supabase, real Gemini — or --ai=recorded)
 *   • npm run demo:reset             (live Supabase, recorded AI)
 *   • src/lib/pipeline/__tests__/fixtures.test.ts  (in-memory DB, recorded AI, offline IFSC)
 */
import fs from "node:fs";
import path from "node:path";
import { getDocumentAI, type DocumentAIProvider } from "@/lib/ai";
import { RecordedAI, UnavailableAI, type Recording } from "@/lib/ai/recorded";
import { FRAUD_CODES, GENERIC, GENERIC_BANK, GENERIC_TAX } from "@/lib/pipeline/findings";
import { IFSC_FALLBACK, type IfscLookup } from "@/lib/pipeline/lookups";
import { createRun, runPipeline } from "@/lib/pipeline/orchestrator";
import type { Db, PipelineEvent } from "@/lib/pipeline/types";
import { recordHumanDecision } from "@/lib/review/decide";
import { resubmit } from "@/lib/submissions/resubmit";
import { createSubmission, type Slot, type UploadFile } from "@/lib/submissions/service";
import { BUCKET } from "@/lib/pipeline/stages/util";
import { FIXTURES, getFixture, groupOf, type DocVariant, type Expectation, type Fixture } from "./definitions";

export const FIXTURES_DIR = path.join(process.cwd(), "fixtures");
const MIME: Record<string, string> = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

export type AiMode = "real" | "recorded";

export type RunnerOptions = {
  db: Db;
  /** The supplier account that submits the fixture (used when `ownerFor` isn't given). */
  ownerId: string;
  /** One supplier account per fixture company (run:fixture), so fixtures never land on the demo supplier. */
  ownerFor?: (fixtureId: string) => Promise<string>;
  reviewerId: string;
  ai: AiMode;
  ifscLookup?: (ifsc: string) => Promise<IfscLookup>;
  onEvent?: (e: PipelineEvent) => void;
  log?: (line: string) => void;
  /** Who "invited" invite fixtures (F17). Defaults to the first requester profile. */
  requesterId?: string;
};

// ───────────────────────────────────────────────────────────── documents & AI

export function recordingPath(docPath: string) {
  return path.join(FIXTURES_DIR, `${docPath}.ai.json`);
}

export function loadRecording(docPath: string): Recording | null {
  const p = recordingPath(docPath);
  return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as Recording) : null;
}

export function loadFiles(docs: DocVariant[]): UploadFile[] {
  return docs.map((d) => {
    const p = path.join(FIXTURES_DIR, d.path);
    return { slot: d.slot as Slot, fileName: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)), contentType: MIME[path.extname(p).toLowerCase()] ?? "application/octet-stream" };
  });
}

/** The provider for one run. Recorded readings are looked up by upload slot (the name the pipeline gives each document). */
export function aiFor(fx: Fixture, docsBySlot: Map<string, DocVariant>, mode: AiMode): DocumentAIProvider {
  if (fx.ai === "down") return new UnavailableAI();
  if (mode === "real") return getDocumentAI();
  const bySlot: Record<string, Recording> = {};
  for (const [slot, d] of docsBySlot) {
    const r = loadRecording(d.path);
    if (r) bySlot[slot] = r;
  }
  return new RecordedAI(bySlot);
}

/** IFSC lookup without the network: the fixture IFSCs (mirrors of the live Razorpay data). */
export async function offlineIfscLookup(ifsc: string): Promise<IfscLookup> {
  const fb = IFSC_FALLBACK[ifsc.toUpperCase()];
  return fb ? { status: "found", info: { ...fb, source: "fallback" } } : { status: "not_found", source: "razorpay" };
}

// ───────────────────────────────────────────────────────────── reset

const runKey = (id: string, step: string) => `fixture-${id}-${step}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/** Vendors created by earlier runs of these fixtures (found through the run idempotency keys). */
export async function fixtureVendorIds(db: Db, ids: string[]): Promise<string[]> {
  const vendorIds = new Set<string>();
  for (const id of ids) {
    const { data: runs } = await db.from("runs").select("submission_id").like("idempotency_key", `fixture-${id}-%`);
    const subIds = [...new Set((runs ?? []).map((r) => r.submission_id as string))];
    if (!subIds.length) continue;
    const { data: subs } = await db.from("submissions").select("vendor_id").in("id", subIds);
    for (const s of subs ?? []) vendorIds.add(s.vendor_id as string);
  }
  return [...vendorIds];
}

/** Delete earlier copies of these fixtures (vendors cascade to bank, submissions, documents, runs, findings, messages). */
export async function resetFixtures(db: Db, ids: string[]): Promise<number> {
  const vendorIds = await fixtureVendorIds(db, ids);
  if (!vendorIds.length) return 0;
  await db.from("risk_flags").delete().in("related_vendor_id", vendorIds); // flags they raised on other vendors
  for (const vid of vendorIds) {
    const { data: v } = await db.from("vendors").select("owner_profile_id").eq("id", vid).maybeSingle();
    const { data: subs } = await db.from("submissions").select("id").eq("vendor_id", vid);
    for (const s of subs ?? []) {
      const prefix = `${v?.owner_profile_id}/${s.id}`;
      const { data: objs } = await db.storage.from(BUCKET).list(prefix);
      if (objs?.length) await db.storage.from(BUCKET).remove(objs.map((o: { name: string }) => `${prefix}/${o.name}`));
    }
  }
  await db.from("vendors").delete().in("id", vendorIds);
  return vendorIds.length;
}

// ───────────────────────────────────────────────────────────── checks

export type Actual = {
  decision: string | null;
  recommendation: string | null;
  codes: string[];
  fixItems: string[];
  portalSubject: string | null;
  portalBody: string | null;
  priority: { score: number; tier: string } | null;
};

export type CheckResult = { ok: boolean; problems: string[]; actual: Actual; aiUnavailable: boolean };

/** Words that would reveal fraud logic if they ever reached the vendor (Section 10). */
const REVEALING = [/duplicate bank/i, /another vendor/i, /already belongs/i, /impersonat/i, /injection/i, /instruct/i, /similarit/i, /\bscore\b/i, /holder name/i, /inside (the|your) GSTIN/i, /fraud/i, /strategic/i, /risk/i];
const GENERIC_MESSAGES = new Set(["", GENERIC, GENERIC_BANK, GENERIC_TAX]);

/** Problems if any vendor-facing text could reveal why a fraud-class check fired. */
export function leakProblems(findings: { check_code: string; severity: string; vendor_message: string; internal_message: string }[], portalText: string): string[] {
  const problems: string[] = [];
  for (const f of findings) {
    if (FRAUD_CODES.has(f.check_code) && !GENERIC_MESSAGES.has(f.vendor_message)) problems.push(`${f.check_code} vendor message is not generic: "${f.vendor_message}"`);
    if (f.vendor_message && f.internal_message && f.vendor_message.includes(f.internal_message)) problems.push(`${f.check_code} vendor message contains the internal reason`);
  }
  for (const re of REVEALING) if (re.test(portalText)) problems.push(`vendor-facing message mentions ${re}`);
  return problems;
}

export async function checkRun(db: Db, runId: string, expect: Expectation, ctx: { vendorId: string; fixture: Fixture; isDown: boolean }): Promise<CheckResult> {
  const [{ data: run }, { data: stages }, { data: findings }, { data: msgs }] = await Promise.all([
    db.from("runs").select("decision").eq("id", runId).single(),
    db.from("run_stages").select("key, output").eq("run_id", runId),
    db.from("findings").select("check_code, severity, vendor_message, internal_message").eq("run_id", runId),
    db.from("messages").select("subject, body, items").eq("run_id", runId).eq("channel", "portal"),
  ]);
  const out = (k: string) => (stages ?? []).find((s) => s.key === k)?.output as Record<string, unknown> | undefined;
  const msg = (msgs ?? [])[0] as { subject: string; body: string; items: { message: string }[] } | undefined;
  const pr = out("priority") as { score: number; tier: string } | undefined;
  const actual: Actual = {
    decision: (run?.decision as string) ?? null,
    recommendation: (out("decision")?.recommendation as string) ?? null,
    codes: [...new Set((findings ?? []).map((f) => f.check_code as string))],
    fixItems: (msg?.items ?? []).map((i) => i.message),
    portalSubject: msg?.subject ?? null,
    portalBody: msg?.body ?? null,
    priority: pr ? { score: pr.score, tier: pr.tier } : null,
  };
  const p: string[] = [];
  if (actual.decision !== expect.decision) p.push(`decision ${actual.decision} ≠ ${expect.decision}`);
  if (actual.recommendation !== expect.recommendation) p.push(`recommendation ${actual.recommendation} ≠ ${expect.recommendation}`);
  for (const c of expect.codes ?? []) if (!actual.codes.includes(c)) p.push(`missing finding ${c}`);
  for (const c of expect.absentCodes ?? []) if (actual.codes.includes(c)) p.push(`unexpected finding ${c}`);
  if (expect.fixItems && JSON.stringify(actual.fixItems) !== JSON.stringify(expect.fixItems)) p.push(`fix items ${JSON.stringify(actual.fixItems)} ≠ ${JSON.stringify(expect.fixItems)}`);
  for (const [code, text] of Object.entries(expect.findingVendorMessages ?? {})) {
    const f = (findings ?? []).find((x) => x.check_code === code);
    if (f && f.vendor_message !== text) p.push(`${code} vendor message "${f.vendor_message}" ≠ "${text}"`);
  }
  if (expect.portalSubject && actual.portalSubject !== expect.portalSubject) p.push(`portal subject "${actual.portalSubject}" ≠ "${expect.portalSubject}"`);
  if (expect.priority) {
    const s = actual.priority;
    if (!s) p.push("no priority score");
    else {
      if (expect.priority.tier && s.tier !== expect.priority.tier) p.push(`priority tier ${s.tier} ≠ ${expect.priority.tier}`);
      if (expect.priority.min !== undefined && s.score < expect.priority.min) p.push(`priority ${s.score} < ${expect.priority.min}`);
      if (expect.priority.max !== undefined && s.score > expect.priority.max) p.push(`priority ${s.score} > ${expect.priority.max}`);
    }
  }
  if (expect.riskFlags) {
    const { data: mine } = await db.from("risk_flags").select("code, related_vendor_id").eq("vendor_id", ctx.vendorId).eq("code", expect.riskFlags.code);
    if (!mine?.length) p.push(`no ${expect.riskFlags.code} risk flag on this vendor`);
    if (expect.riskFlags.alsoOnFixture) {
      const others = await fixtureVendorIds(db, [expect.riskFlags.alsoOnFixture]);
      const { data: theirs } = others.length
        ? await db.from("risk_flags").select("id").in("vendor_id", others).eq("related_vendor_id", ctx.vendorId).eq("code", expect.riskFlags.code)
        : { data: [] };
      if (!theirs?.length) p.push(`no ${expect.riskFlags.code} risk flag on ${expect.riskFlags.alsoOnFixture}'s vendor`);
    }
  }
  const portalText = [msg?.subject, msg?.body, ...(msg?.items ?? []).map((i) => i.message)].join("\n");
  p.push(...leakProblems((findings ?? []) as { check_code: string; severity: string; vendor_message: string; internal_message: string }[], portalText));

  const aiUnavailable = !ctx.isDown && actual.codes.includes("AI_UNAVAILABLE") && !(expect.codes ?? []).includes("AI_UNAVAILABLE");
  return { ok: p.length === 0, problems: p, actual, aiUnavailable };
}

// ───────────────────────────────────────────────────────────── run

export type StepOutcome = { step: "submit" | "resubmit"; runId: string; vendorId: string; submissionId: string; durationMs: number; check: CheckResult; note?: string };
export type FixtureOutcome = { fixture: Fixture; steps: StepOutcome[]; ok: boolean };

/** Make sure F1 is an approved vendor (Section 18: "F1 must be approved first" for E3 and E12). */
export async function ensureF1Approved(opts: RunnerOptions): Promise<{ vendorId: string; created: boolean }> {
  const { db } = opts;
  const f1 = getFixture("F1");
  for (const vid of await fixtureVendorIds(db, ["F1"])) {
    const { data: v } = await db.from("vendors").select("id, status").eq("id", vid).maybeSingle();
    if (!v) continue;
    if (v.status === "approved") return { vendorId: vid, created: false };
    const { data: sub } = await db.from("submissions").select("id").eq("vendor_id", vid).order("version", { ascending: false }).limit(1).maybeSingle();
    const { data: run } = sub ? await db.from("runs").select("id").eq("submission_id", sub.id).order("created_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
    const { data: stage } = run ? await db.from("run_stages").select("output").eq("run_id", run.id).eq("key", "decision").maybeSingle() : { data: null };
    if (run && (stage?.output as { recommendation?: string } | null)?.recommendation === "approve") {
      await recordHumanDecision(db, { runId: run.id, reviewerId: opts.reviewerId, decision: "approved", reason: "Demo setup: F1 approved so E3/E12 have an existing vendor to collide with." });
      opts.log?.("F1 approved by the demo reviewer (it is the 'existing vendor' for E3/E12).");
      return { vendorId: vid, created: false };
    }
  }
  // No usable F1: run it with the recorded AI reading (no API requests) and approve it — but only if
  // the run came out clean; never approve a run the engine didn't recommend.
  const out = await runFixture(f1, { ...opts, ai: "recorded", onEvent: undefined }, { skipPrerequisites: true });
  const step = out.steps[0];
  if (step.check.actual.recommendation !== "approve") {
    throw new Error(`Could not prepare an approved F1: its run recommends ${step.check.actual.recommendation} (${step.check.actual.codes.join(", ")}). Run npm run demo:reset.`);
  }
  await recordHumanDecision(db, { runId: step.runId, reviewerId: opts.reviewerId, decision: "approved", reason: "Demo setup: F1 approved so E3/E12 have an existing vendor to collide with." });
  opts.log?.("F1 submitted (recorded AI) and approved — it is the 'existing vendor' for E3/E12.");
  return { vendorId: step.vendorId, created: true };
}

async function runOnce(fx: Fixture, opts: RunnerOptions, submissionId: string, vendorId: string, step: "submit" | "resubmit", docsBySlot: Map<string, DocVariant>, expect: Expectation): Promise<StepOutcome> {
  const { runId } = await createRun(opts.db, { submissionId, trigger: step, idempotencyKey: runKey(fx.id, step) });
  const result = await runPipeline(opts.db, runId, { ai: aiFor(fx, docsBySlot, opts.ai), onEvent: opts.onEvent, ifscLookup: opts.ifscLookup });
  const check = await checkRun(opts.db, runId, expect, { vendorId, fixture: fx, isDown: fx.ai === "down" });
  return { step, runId, vendorId, submissionId, durationMs: result.durationMs, check };
}

export async function runFixture(fx: Fixture, opts: RunnerOptions, flags: { skipPrerequisites?: boolean } = {}): Promise<FixtureOutcome> {
  if (fx.requiresF1Approved && !flags.skipPrerequisites) await ensureF1Approved(opts);
  const removed = await resetFixtures(opts.db, groupOf(fx).map((x) => x.id));
  if (removed) opts.log?.(`Reset: removed ${removed} earlier fixture vendor(s) of this company.`);

  if (opts.ownerFor) opts = { ...opts, ownerId: await opts.ownerFor(fx.id) };
  const docsBySlot = new Map(fx.documents.map((d) => [d.slot as string, d]));
  const { vendorId, submissionId } = await createSubmission(opts.db, { ownerProfileId: opts.ownerId, form: fx.form, files: loadFiles(fx.documents) });
  if (fx.invite) await attachFixtureInvite(opts, fx, vendorId);
  const steps: StepOutcome[] = [await runOnce(fx, opts, submissionId, vendorId, "submit", docsBySlot, fx.expect)];

  if (fx.resubmit && steps[0].check.ok) {
    // The vendor fixes ONLY the items on the fix list; the rest is carried over.
    const r = await resubmit(opts.db, { ownerProfileId: opts.ownerId, vendorId, form: fx.resubmit.form, files: loadFiles(fx.resubmit.documents) });
    for (const d of fx.resubmit.documents) docsBySlot.set(d.slot, d);
    const s = await runOnce(fx, opts, r.submissionId, vendorId, "resubmit", docsBySlot, fx.resubmit.expect);
    s.note = `v${r.version}: replaced ${r.replaced.join(", ") || "nothing"}; carried over ${r.carriedOver.join(", ") || "nothing"}`;
    steps.push(s);
  }
  return { fixture: fx, steps, ok: steps.every((s) => s.check.ok) && (!fx.resubmit || steps.length === 2) };
}

/** Invite fixtures: an accepted employee invite (need-by relative to today, IST) linked to the vendor. */
async function attachFixtureInvite(opts: RunnerOptions, fx: Fixture, vendorId: string) {
  const inv = fx.invite!;
  let requester = opts.requesterId;
  if (!requester) {
    const { data } = await opts.db.from("profiles").select("id").eq("role", "requester").limit(1).maybeSingle();
    requester = data?.id;
  }
  if (!requester) throw new Error(`${fx.id} needs a requester account — run "npm run seed" (or demo:reset).`);
  const now = new Date();
  const neededBy = new Date(now.getTime() + 5.5 * 3_600_000 + inv.neededInDays * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await opts.db
    .from("vendor_invites")
    .insert({
      token_hash: `fixture-${fx.id}-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
      company_name: fx.form.legal_name,
      contact_email: fx.form.contact_email,
      needed_by: neededBy,
      category: inv.category,
      expected_annual_spend_inr: inv.spend,
      reason: inv.reason,
      urgent_justification: inv.urgentJustification ?? null,
      spend_status: inv.spend > 5_000_000 ? "unverified" : "not_required",
      requested_by: requester,
      status: "accepted",
      accepted_at: now.toISOString(),
      vendor_id: vendorId,
      expires_at: new Date(now.getTime() + 14 * 86_400_000).toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Could not create ${fx.id}'s invite: ${error?.message}`);
  await opts.db.from("vendors").update({ invite_id: data.id }).eq("id", vendorId);
  opts.log?.(`Invite from the demo requester attached (needed by ${neededBy}).`);
}

export { FIXTURES };
