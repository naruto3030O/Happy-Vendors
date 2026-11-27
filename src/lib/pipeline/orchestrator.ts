/**
 * Pipeline orchestrator (CLAUDE.md Sections 5 and 8).
 *
 * For each of the 14 stages:  write stage = running → do the work → write passed/warning/failed
 * + summary + output, and insert its findings. Every write goes to the DB as it happens, so the
 * live run view (Realtime on run_stages) animates, and a crash mid-run is visible, not silent.
 *
 * Takes a Supabase client as a parameter (service role) so the same code runs from a Next.js
 * route (after the response) and from `npm run run:fixture` in a terminal.
 */
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { getDocumentAI, type DocumentAIProvider } from "@/lib/ai";
import { makeFinding } from "./findings";
import { STAGES } from "./stages";
import { SEVERITY_RANK, type Db, type DocCtx, type Finding, type PipelineContext, type PipelineEvent, type Rules, type Settings, type StageResult, type StageStatus } from "./types";

export type RunOptions = {
  ai?: DocumentAIProvider;
  onEvent?: (e: PipelineEvent) => void;
  now?: () => Date;
};

/** Create a run for a submitted submission. Idempotent on `idempotencyKey` (Section 17). */
export async function createRun(
  db: Db,
  opts: { submissionId: string; trigger: "submit" | "resubmit" | "manual_rerun"; idempotencyKey?: string },
): Promise<{ runId: string; existing: boolean }> {
  if (opts.idempotencyKey) {
    const { data: existing } = await db.from("runs").select("id").eq("idempotency_key", opts.idempotencyKey).maybeSingle();
    if (existing) return { runId: existing.id, existing: true };
  }
  const { data: cfg } = await db.from("rules_config").select("version").eq("is_active", true).maybeSingle();
  const { data, error } = await db
    .from("runs")
    .insert({
      submission_id: opts.submissionId,
      status: "queued",
      trigger: opts.trigger,
      idempotency_key: opts.idempotencyKey ?? null,
      config_version: cfg?.version ?? null,
    })
    .select("id")
    .single();
  if (error) {
    // Lost a race on the idempotency key: return the winner.
    if (opts.idempotencyKey && error.code === "23505") {
      const { data: again } = await db.from("runs").select("id").eq("idempotency_key", opts.idempotencyKey).single();
      if (again) return { runId: again.id, existing: true };
    }
    throw new Error(`Could not create run: ${error.message}`);
  }
  return { runId: data.id, existing: false };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Config snapshot = code defaults overlaid with the admin's active rules_config. */
export function mergeRules(base: Record<string, unknown>, override: unknown): Record<string, unknown> {
  if (!isPlainObject(override)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(override)) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? mergeRules(base[k] as Record<string, unknown>, v) : v;
  }
  return out;
}

async function loadContext(db: Db, runId: string, opts: RunOptions): Promise<PipelineContext> {
  const { data: run, error: runErr } = await db.from("runs").select("id, submission_id, trigger, created_at, config_version").eq("id", runId).single();
  if (runErr || !run) throw new Error(`Run ${runId} not found: ${runErr?.message}`);
  const { data: submission, error: subErr } = await db
    .from("submissions")
    .select("id, vendor_id, version, form_data, submitted_at")
    .eq("id", run.submission_id)
    .single();
  if (subErr || !submission) throw new Error(`Submission not found: ${subErr?.message}`);
  const [{ data: vendor }, { data: bank }, { data: docs }, { data: cfg }, { data: settingsRows }] = await Promise.all([
    db.from("vendors").select("*").eq("id", submission.vendor_id).single(),
    db
      .from("bank_accounts")
      .select("id, holder_name, account_number_hash, account_last4, ifsc")
      .eq("vendor_id", submission.vendor_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.from("documents").select("id, submission_id, slot, storage_path, mime_type, size_bytes").eq("submission_id", submission.id).order("created_at"),
    run.config_version !== null
      ? db.from("rules_config").select("version, data").eq("version", run.config_version).maybeSingle()
      : db.from("rules_config").select("version, data").eq("is_active", true).maybeSingle(),
    db.from("settings").select("key, value"),
  ]);
  if (!vendor) throw new Error("Vendor not found");

  const settingsMap = Object.fromEntries((settingsRows ?? []).map((r) => [r.key, r.value]));
  const settings: Settings = {
    autonomy_level: settingsMap.autonomy_level === "auto_clean" ? "auto_clean" : "assist",
    sla_hours: { tier1: 4, high: 24, standard: 48, ...(settingsMap.sla_hours ?? {}) },
  };

  return {
    db,
    ai: opts.ai ?? getDocumentAI(),
    now: opts.now ?? (() => new Date()),
    runId,
    run,
    submission,
    vendor,
    bank: bank ?? null,
    form: submission.form_data ?? {},
    docs: (docs ?? []).map((row): DocCtx => ({ row })),
    rules: mergeRules(DEFAULT_RULES as unknown as Record<string, unknown>, cfg?.data) as Rules,
    rulesVersion: cfg?.version ?? null,
    settings,
    findings: [],
    outputs: {},
    onEvent: opts.onEvent,
  };
}

function deriveStatus(result: StageResult): StageStatus {
  if (result.status) return result.status;
  const worst = (result.findings ?? []).reduce((m, f) => Math.max(m, SEVERITY_RANK[f.severity]), -1);
  if (worst >= SEVERITY_RANK.fixable) return "failed";
  if (worst === SEVERITY_RANK.review) return "warning";
  return "passed";
}

/** JSON-safe copy of a stage output (drops bytes / functions / internal keys). */
function toJson(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v ?? null, (k, val) => (k.startsWith("__") || val instanceof Uint8Array ? undefined : val)));
}

async function audit(db: Db, action: string, runId: string, after: unknown) {
  await db.from("audit_log").insert({ actor_id: null, actor_role: "system", action, entity: "run", entity_id: runId, after: toJson(after) });
}

export async function runPipeline(db: Db, runId: string, opts: RunOptions = {}) {
  const started = Date.now();
  let ctx: PipelineContext;
  try {
    ctx = await loadContext(db, runId, opts);
  } catch (e) {
    await db.from("runs").update({ status: "failed", finished_at: new Date().toISOString() }).eq("id", runId);
    throw e;
  }

  // Fresh stage rows (a re-run of the same run id starts clean).
  await db.from("findings").delete().eq("run_id", runId);
  await db.from("run_stages").delete().eq("run_id", runId);
  const { error: stErr } = await db
    .from("run_stages")
    .insert(STAGES.map((s, i) => ({ run_id: runId, order: i + 1, key: s.key, label: s.label, status: "waiting" })));
  if (stErr) throw new Error(`Could not create stages: ${stErr.message}`);

  await db
    .from("runs")
    .update({ status: "running", started_at: new Date(started).toISOString(), config_version: ctx.rulesVersion })
    .eq("id", runId);
  await audit(db, "run.started", runId, { trigger: ctx.run.trigger, config_version: ctx.rulesVersion, ai: `${ctx.ai.name}/${ctx.ai.model}` });

  for (const [i, stage] of STAGES.entries()) {
    const order = i + 1;
    const t0 = Date.now();
    ctx.onEvent?.({ type: "stage_start", key: stage.key, label: stage.label, order });
    await db.from("run_stages").update({ status: "running", started_at: new Date(t0).toISOString() }).eq("run_id", runId).eq("key", stage.key);

    let result: StageResult;
    try {
      result = await stage.run(ctx);
    } catch (e) {
      // Fail safe, never fail silent: an internal error becomes a review finding, never an approval.
      const msg = e instanceof Error ? e.message : String(e);
      result = {
        status: "failed",
        summary: `Automated check unavailable: ${msg.slice(0, 200)}`,
        findings: [makeFinding(ctx.rules, stage.key, "AI_UNAVAILABLE", { internal: `Stage ${stage.key} crashed: ${msg}` })],
      };
    }
    const findings: Finding[] = result.findings ?? [];
    const status = deriveStatus(result);
    ctx.findings.push(...findings);
    ctx.outputs[stage.key] = result.output;

    if (findings.length) {
      const { error } = await db.from("findings").insert(findings.map((f) => ({ ...f, run_id: runId, evidence: toJson(f.evidence) })));
      if (error) throw new Error(`Could not store findings for ${stage.key}: ${error.message}`);
    }
    await db
      .from("run_stages")
      .update({ status, summary: result.summary, output: toJson(result.output), finished_at: new Date().toISOString() })
      .eq("run_id", runId)
      .eq("key", stage.key);
    ctx.onEvent?.({ type: "stage_end", key: stage.key, label: stage.label, order, status, summary: result.summary, durationMs: Date.now() - t0, findings });
  }

  const dec = ctx.outputs.decision as { runDecision?: string; recommendation?: string } | undefined;
  const finished = Date.now();
  if (!dec?.runDecision) {
    // The decision stage itself failed: never leave the vendor in limbo — route to a human.
    await db.from("runs").update({ decision: "needs_review" }).eq("id", runId);
    await db.from("vendors").update({ status: "needs_review" }).eq("id", ctx.vendor.id);
  }
  await db
    .from("runs")
    .update({ status: "completed", finished_at: new Date(finished).toISOString(), duration_ms: finished - started })
    .eq("id", runId);
  await audit(db, "run.completed", runId, {
    decision: dec?.runDecision ?? "needs_review",
    recommendation: dec?.recommendation ?? "review",
    findings: ctx.findings.map((f) => `${f.severity}:${f.check_code}`),
    duration_ms: finished - started,
  });
  ctx.onEvent?.({ type: "run_end", decision: dec?.runDecision ?? "needs_review", recommendation: dec?.recommendation ?? "review", durationMs: finished - started });
  return { runId, decision: dec?.runDecision ?? "needs_review", recommendation: dec?.recommendation ?? "review", findings: ctx.findings, durationMs: finished - started };
}
