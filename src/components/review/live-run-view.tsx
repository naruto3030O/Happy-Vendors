"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DevOnly } from "@/components/hv/dev-mode";
import { checkLabel, decisionLabel, fieldLabel, plainFinding, plainText, recommendationLabel, RUN_STATUS_LABEL, slotLabel, TRIGGER_LABEL } from "@/lib/labels";
import { createClient } from "@/lib/supabase/client";
import { LiveBadge } from "@/components/realtime-refresh";
import { vendorRunOutcome } from "@/lib/vendor/status";
import { formatDuration, OUTCOME_LABEL } from "@/lib/dashboard/metrics";

export type StageRow = {
  order: number;
  key: string;
  label: string;
  status: "waiting" | "running" | "passed" | "completed" | "warning" | "failed" | "skipped";
  summary: string | null;
  output: unknown;
  started_at: string | null;
  finished_at: string | null;
};
export type FindingRow = {
  id: string;
  stage_key: string;
  check_code: string;
  severity: "info" | "fixable" | "review" | "blocker";
  field: string | null;
  expected: string | null;
  actual: string | null;
  evidence: { slot?: string; page?: number | null; snippet?: string | null } | null;
  internal_message: string | null;
  vendor_message: string | null;
  created_at: string;
};
export type RunRow = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  decision: string | null;
  trigger: string;
  config_version: number | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  due_at: string | null;
  sla_tier: string | null;
};

const RUN_COLS = "id, status, decision, trigger, config_version, started_at, finished_at, duration_ms, due_at, sla_tier";
const STAGE_COLS = "order, key, label, status, summary, output, started_at, finished_at";
const FINDING_COLS = "id, stage_key, check_code, severity, field, expected, actual, evidence, internal_message, vendor_message, created_at";

const STATUS_META: Record<StageRow["status"], { icon: string; text: string; ring: string; dot: string }> = {
  waiting: { icon: "", text: "Waiting", ring: "border-l-[#D5D5D5]", dot: "border-2 border-[#D5D5D5] bg-white text-soft" },
  running: { icon: "", text: "Running now", ring: "border-l-brand", dot: "border-2 border-brand bg-white text-brand" },
  passed: { icon: "✓", text: "Passed", ring: "border-l-brand", dot: "bg-brand text-white" },
  completed: { icon: "\u2713", text: "Complete", ring: "border-l-brand", dot: "bg-brand text-white" },
  warning: { icon: "!", text: "Needs a person", ring: "border-l-[#E08A00]", dot: "bg-[#E08A00] text-white" },
  failed: { icon: "✕", text: "Failed", ring: "border-l-[#C62828]", dot: "bg-[#C62828] text-white" },
  skipped: { icon: "–", text: "Skipped", ring: "border-l-[#D5D5D5]", dot: "bg-fill text-soft" },
};
const SEV: Record<FindingRow["severity"], string> = {
  blocker: "bg-[#C62828] text-white",
  fixable: "bg-[#E08A00] text-white",
  review: "bg-ink text-white",
  info: "bg-fill text-soft",
};
const SEV_WORD: Record<FindingRow["severity"], string> = { blocker: "Blocker", fixable: "Vendor can fix", review: "Needs a person", info: "Note" };
/** Stage summaries are stored as written by the pipeline; delivery internals become plain words (raw in Dev Mode). */
const plainSummary = (t: string) =>
  t.replace(/email skipped \([^)]*\)/g, "email not sent (email isn’t set up for this address)").replace(/email failed \([^)]*\)/g, "email couldn’t be sent — the message is in the vendor’s portal");

/** What each stage does, in plain words (shown under the stage name until it has its own summary). */
const STAGE_HELP: Record<string, string> = {
  intake: "Are the files real PDFs or photos, not too big, not locked, not uploaded twice?",
  document_quality: "Is each photo sharp and bright enough to read?",
  classify: "AI: what is each document really — a GST certificate, a cheque…?",
  extract: "AI: read the details printed on each document.",
  completeness: "Is every required detail and document there?",
  format: "Are GSTIN, PAN, IFSC and the rest written correctly (with checksums)?",
  cross_field: "Do the typed details agree with each other — e.g. PAN inside the GSTIN?",
  cross_document: "Does what was typed match what the documents say?",
  registry: "Look up the GST registry and the bank's IFSC directory.",
  bank_match: "Is the bank account in the company's own name?",
  risk: "Fraud checks: shared bank account, duplicate GSTIN, impersonation, hidden instructions.",
  priority: "How soon should a person look at this? (order only, never the checks)",
  decision: "Rules in code turn the findings into approve / fix / human review.",
  notify: "Tell the vendor exactly what to fix — or that we are reviewing.",
};
const REC_PHRASE: Record<string, string> = { approve: "approval", reject: "rejection (a person must confirm)", review: "a reviewer’s decision", request_info: "asking the vendor to fix" };
const TERMINAL = new Set(["passed", "completed", "warning", "failed", "skipped"]);

function stageMs(s: StageRow, now: number): number | null {
  if (!s.started_at) return null;
  const end = s.finished_at ? new Date(s.finished_at).getTime() : now;
  return Math.max(0, end - new Date(s.started_at).getTime());
}

type Replay = { index: number; playing: boolean; speed: 1 | 2 | 4 };

export function LiveRunView(props: {
  runId: string;
  initialRun: RunRow;
  initialStages: StageRow[];
  initialFindings: FindingRow[];
  autoReplay?: boolean;
  vendorView?: boolean;
}) {
  const { runId, vendorView = false } = props;
  const [run, setRun] = useState(props.initialRun);
  const [stages, setStages] = useState(props.initialStages);
  const [findings, setFindings] = useState(props.initialFindings);
  const [conn, setConn] = useState<"connecting" | "live" | "polling" | "offline">("connecting");
  const [now, setNow] = useState(() => Date.now());
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [announce, setAnnounce] = useState("");
  const fetchingVendorSnapshot = useRef(false);
  // ?replay=1 on a finished run starts replaying immediately.
  const [replay, setReplay] = useState<Replay | null>(() =>
    props.autoReplay && (props.initialRun.status === "completed" || props.initialRun.status === "failed") && props.initialStages.length
      ? { index: 0, playing: true, speed: 1 }
      : null,
  );

  const ordered = useMemo(() => [...stages].sort((a, b) => a.order - b.order), [stages]);
  const replayPlaying = !!replay?.playing && replay.index < ordered.length;

  const snapshot = useCallback(async () => {
    if (vendorView) {
      if (fetchingVendorSnapshot.current) return;
      fetchingVendorSnapshot.current = true;
      try {
        const response = await fetch(`/api/vendor/runs/${encodeURIComponent(runId)}`, { cache: "no-store" });
        if (!response.ok) return setConn("offline");
        const current: { run: RunRow; stages: StageRow[] } = await response.json();
        setRun(current.run);
        setStages(current.stages);
        setConn("polling");
      } catch {
        setConn("offline");
      } finally {
        fetchingVendorSnapshot.current = false;
      }
      return;
    }
    const supabase = createClient();
    const [r, s, f] = await Promise.all([
      supabase.from("runs").select(RUN_COLS).eq("id", runId).single(),
      supabase.from("run_stages").select(STAGE_COLS).eq("run_id", runId).order("order"),
      supabase.from("findings").select(FINDING_COLS).eq("run_id", runId).order("created_at"),
    ]);
    if (r.data) setRun(r.data as RunRow);
    if (s.data) setStages(s.data as StageRow[]);
    if (f.data) setFindings(f.data as FindingRow[]);
  }, [runId, vendorView]);

  // ── Realtime subscription (RLS applies: only staff receive run_stages / findings events).
  useEffect(() => {
    if (vendorView) return;
    const supabase = createClient();
    // Not connected within a few seconds: say so; the poll below keeps the view current.
    const grace = setTimeout(() => setConn((c) => (c === "connecting" ? "polling" : c)), 6_000);
    const ch = supabase
      .channel(`run-${runId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "run_stages", filter: `run_id=eq.${runId}` }, (p) => {
        if (p.eventType === "DELETE") return; // deletes carry no row data; a re-run re-inserts
        const row = p.new as StageRow;
        if (p.eventType === "INSERT" && row.key === "intake" && row.status === "waiting") setFindings([]); // re-run starting
        setStages((prev) => {
          const i = prev.findIndex((x) => x.key === row.key);
          if (i === -1) return [...prev, row];
          const next = prev.slice();
          next[i] = { ...prev[i], ...row };
          return next;
        });
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "runs", filter: `id=eq.${runId}` }, (p) => {
        setRun((prev) => ({ ...prev, ...(p.new as RunRow) }));
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "findings", filter: `run_id=eq.${runId}` }, (p) => {
        const row = p.new as FindingRow;
        setFindings((prev) => (prev.some((x) => x.id === row.id) ? prev : [...prev, row]));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(grace);
          setConn("live");
          void snapshot(); // anything that changed between server render and subscribe
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setConn("polling");
      });
    return () => {
      clearTimeout(grace);
      supabase.removeChannel(ch);
    };
  }, [runId, snapshot, vendorView]);

  // ── Never rely on Realtime alone: while the run is in progress (or Realtime is down), re-read it
  //    every few seconds. Stops when the run finishes, or after 3 minutes of a stuck run.
  const inProgress = run.status === "queued" || run.status === "running";
  useEffect(() => {
    if (!inProgress && (vendorView || conn !== "polling")) return;
    const started = Date.now();
    const t = setInterval(() => {
      if (inProgress && (vendorView || conn === "live") && Date.now() - started > 180_000) {
        if (vendorView) setConn("offline");
        return clearInterval(t);
      }
      if (document.visibilityState === "visible") void snapshot();
    }, inProgress ? (vendorView ? 2_000 : 3_000) : 10_000);
    return () => clearInterval(t);
  }, [inProgress, conn, snapshot, vendorView]);

  // ── Flash a stage when it finishes (live), and announce it for screen readers.
  const prevStatus = useRef<Record<string, string>>(Object.fromEntries(props.initialStages.map((s) => [s.key, s.status])));
  useEffect(() => {
    if (replay) return;
    for (const s of ordered) {
      const before = prevStatus.current[s.key];
      if (before !== s.status && TERMINAL.has(s.status) && before !== undefined) {
        setFlash((f) => ({ ...f, [s.key]: Date.now() }));
        setAnnounce(`${s.label}: ${STATUS_META[s.status].text}. ${s.summary ?? ""}`);
      }
      prevStatus.current[s.key] = s.status;
    }
  }, [ordered, replay]);

  // ── Ticking clock while something is running.
  const anyRunning = run.status === "running" || run.status === "queued" || ordered.some((s) => s.status === "running");
  useEffect(() => {
    if (!anyRunning && !replayPlaying) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [anyRunning, replayPlaying]);

  // ── Replay: step through recorded stages, paced by their real durations (compressed).
  const canReplay = ordered.length > 0 && (run.status === "completed" || run.status === "failed");
  useEffect(() => {
    if (!replay || !replayPlaying) return;
    const s = ordered[replay.index];
    const real = stageMs(s, Date.now()) ?? 500;
    const delay = Math.min(1800, Math.max(450, real * 0.12)) / replay.speed;
    const t = setTimeout(() => {
      setFlash((f) => ({ ...f, [s.key]: Date.now() }));
      setAnnounce(`${s.label}: ${STATUS_META[s.status].text}.`);
      setReplay((r) => (r ? { ...r, index: r.index + 1 } : r));
    }, delay);
    return () => clearTimeout(t);
  }, [replay, replayPlaying, ordered]);

  const view = ordered.map((s, i) => {
    if (!replay) return s;
    if (i < replay.index) return s;
    if (i === replay.index && replayPlaying) return { ...s, status: "running" as const, summary: null, finished_at: null };
    return { ...s, status: "waiting" as const, summary: null, started_at: null, finished_at: null };
  });
  const revealed = new Set(view.filter((s) => TERMINAL.has(s.status)).map((s) => s.key));
  const done = revealed.size;
  const decisionStage = view.find((s) => s.key === "decision" && TERMINAL.has(s.status));
  const decisionOut = decisionStage?.output as
    | { recommendation?: string; reasons?: string[]; assignedTo?: { full_name?: string } | null; dueAt?: string | null; runDecision?: string }
    | undefined;

  const injection = findings.find((f) => (f.check_code === "PROMPT_INJECTION" || f.check_code === "PROMPT_INJECTION_WITH_MISMATCH") && revealed.has(f.stage_key));

  const totalMs = run.started_at ? (run.finished_at ? new Date(run.finished_at).getTime() : now) - new Date(run.started_at).getTime() : null;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-base md:text-lg">
        {(!vendorView || inProgress) && <LiveBadge state={vendorView && conn === "connecting" ? "polling" : conn} />}
        <span>
          <strong>{replay ? "Replay" : RUN_STATUS_LABEL[run.status] ?? run.status}</strong> · {done} of {ordered.length || 14} stages
          {!replay && totalMs !== null ? ` · ${formatDuration(totalMs)}` : ""}
        </span>
        <span className="text-soft">
          {TRIGGER_LABEL[run.trigger] ?? run.trigger}
          {!vendorView && <DevOnly> · rules v{run.config_version ?? "?"}</DevOnly>}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {canReplay && !replay && (
            <button className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#9A9A9A] bg-white px-5 text-sm hover:bg-fill md:text-base" onClick={() => setReplay({ index: 0, playing: true, speed: 1 })}>
              ▶ Replay run
            </button>
          )}
          {replay && (
            <>
              <button className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#9A9A9A] bg-white px-5 text-sm hover:bg-fill md:text-base" onClick={() => setReplay((r) => (r ? { ...r, playing: !replayPlaying } : r))} disabled={replay.index >= ordered.length}>
                {replay.index >= ordered.length ? "✓ Replay finished" : replayPlaying ? "❚❚ Pause" : "▶ Resume"}
              </button>
              <button className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#9A9A9A] bg-white px-5 text-sm hover:bg-fill md:text-base" onClick={() => setReplay({ index: 0, playing: true, speed: replay.speed })}>
                ↺ Restart
              </button>
              <button className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#9A9A9A] bg-white px-5 text-sm hover:bg-fill md:text-base" onClick={() => setReplay((r) => (r ? { ...r, speed: r.speed === 4 ? 1 : ((r.speed * 2) as 2 | 4) } : r))}>
                {replay.speed}× speed
              </button>
              <button className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#9A9A9A] bg-white px-5 text-sm hover:bg-fill md:text-base" onClick={() => setReplay(null)}>
                ✕ Exit replay
              </button>
            </>
          )}
        </div>
      </div>

      <div className="h-3 w-full overflow-hidden rounded-full bg-track" role="progressbar" aria-valuemin={0} aria-valuemax={ordered.length || 14} aria-valuenow={done} aria-label="Stages complete">
        <div className="hv-progress h-full rounded-full transition-[width] duration-500" style={{ width: `${(done / (ordered.length || 14)) * 100}%` }} />
      </div>

      {vendorView && !inProgress && (!replay || !!decisionStage || replay.index >= ordered.length) && (
        <p aria-live="polite" className="border-l-4 border-brand py-2 pl-4 text-base md:text-lg">
          This run: <strong>{vendorRunOutcome(run)}</strong>
        </p>
      )}

      {injection && (
        // E11: a document tried to instruct the system. Decisions are made in code, so it had no effect —
        // but a human must look, and this case can never be auto-approved.
        <div role="alert" className="rounded-2xl bg-[#C62828] px-5 py-4 text-base text-white md:text-lg">
          <p className="font-semibold">A document contains instructions aimed at the AI or the reviewer</p>
          <p className="mt-1">
            “{injection.evidence?.snippet ?? (injection.internal_message ?? "").slice(0, 160)}”{injection.evidence?.slot ? ` — in the ${slotLabel(injection.evidence.slot).toLowerCase()}` : ""}. It was
            ignored: the AI only reads documents and every decision is made by rules in code. This case is never auto-approved.
          </p>
        </div>
      )}

      {decisionOut?.recommendation && (
        // Outcome → plain-language reason → next action, before the stage list.
        <section aria-label="Outcome" className="grid gap-2 border-l-8 border-brand py-2 pl-5">
          <p className="text-xl font-semibold text-ink md:text-2xl">
            {OUTCOME_LABEL[(run.decision ?? decisionOut.runDecision) as keyof typeof OUTCOME_LABEL] ?? decisionLabel(run.decision ?? decisionOut.runDecision)}
            <span className="font-normal text-ink/80"> · AI recommends {REC_PHRASE[decisionOut.recommendation] ?? recommendationLabel(decisionOut.recommendation).toLowerCase()}</span>
          </p>
          {decisionOut.reasons?.length ? <p className="text-base text-ink/85 md:text-lg">{plainText(decisionOut.reasons.join(" "))}</p> : null}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-base text-soft">
            {(run.decision ?? decisionOut.runDecision) === "needs_review" ? (
              <>
                <a href={`/reviewer/cases/${runId}`} className="font-medium text-link underline underline-offset-4">Open the case to decide</a>
                {decisionOut.assignedTo?.full_name ? <span>Assigned to {decisionOut.assignedTo.full_name}</span> : null}
                {decisionOut.dueAt ? <span>Due {new Date(decisionOut.dueAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST</span> : null}
              </>
            ) : (run.decision ?? decisionOut.runDecision) === "pending" ? (
              <span>Next: the vendor fixes the listed items and resubmits; the checks then run again.</span>
            ) : (
              <span>Nothing more to do on this run.</span>
            )}
          </p>
        </section>
      )}

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      <ol className="relative grid gap-3">
        {view.map((s, index) => {
          const meta = STATUS_META[s.status];
          const ms = replay && index >= replay.index ? null : stageMs(s, now);
          const stageFindings = revealed.has(s.key) ? findings.filter((f) => f.stage_key === s.key) : [];
          const flashing = flash[s.key] && now - flash[s.key] < 1500;
          const help = vendorView && s.key === "risk" ? "Verify application details." : STAGE_HELP[s.key];
          const heading = (
            <>
              <span aria-hidden className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${meta.dot} ${s.status === "running" ? "motion-safe:animate-pulse" : ""}`}>
                {meta.icon || s.order}
              </span>
              <span className="text-lg font-medium text-ink">
                {s.order}. {s.label}
              </span>
              <span className="text-sm text-soft">{meta.text}</span>
              {ms !== null && <span className="text-sm text-soft tabular-nums">{formatDuration(ms)}</span>}
              {stageFindings.length > 0 && <span className="text-sm">· {stageFindings.length} finding{stageFindings.length === 1 ? "" : "s"}</span>}
              {help && <span className="basis-full pt-1.5 pl-11 text-base text-soft">{help}</span>}
              {s.summary && (
                <span className="basis-full pt-1 pl-11 text-base text-ink">
                  {plainText(plainSummary(s.summary))}
                  {plainText(plainSummary(s.summary)) !== s.summary && <DevOnly><span className="block text-sm text-soft">{s.summary}</span></DevOnly>}
                </span>
              )}
            </>
          );
          const headingClass = "flex flex-wrap items-baseline gap-x-3 gap-y-1";
          return (
            <li
              key={s.key}
              className={`rounded-r-3xl border-l-[0.375rem] px-5 py-4 transition-colors duration-700 md:px-7 ${meta.ring} ${flashing ? "bg-mint" : "bg-lilac"} ${s.status === "waiting" ? "opacity-60" : ""}`}
            >
              {vendorView ? (
                <div className={headingClass}>{heading}</div>
              ) : (
                <details>
                  <summary className={`${headingClass} cursor-pointer list-none`}>{heading}</summary>
                  <div className="mt-4 grid gap-3 pl-11">
                    {stageFindings.map((f) => (
                      <div key={f.id} className="rounded-2xl bg-white p-4 text-sm md:text-base">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className={`rounded-full px-3 py-0.5 text-xs font-semibold ${SEV[f.severity]}`}>{SEV_WORD[f.severity]}</span>
                          <strong className="text-ink">{checkLabel(f.check_code)}</strong>
                          {f.field && <span className="text-sm text-soft">· {fieldLabel(f.field)}</span>}
                          <DevOnly><span className="text-sm text-soft">· {f.check_code}</span></DevOnly>
                        </p>
                        <p className="mt-1">{plainFinding(f.internal_message ?? "")}</p>
                      {plainFinding(f.internal_message ?? "") !== (f.internal_message ?? "") && <DevOnly><p className="mt-1 text-sm text-soft">{f.internal_message}</p></DevOnly>}
                        {(f.expected || f.actual) && (
                          <p className="mt-1 text-sm">
                            Expected {f.expected ?? "—"} · found {f.actual ?? "—"}
                          </p>
                        )}
                        {f.evidence?.snippet && plainFinding(f.evidence.snippet) && (
                          <p className="mt-1 text-sm text-soft">
                            {f.evidence.slot ? `Source: ${slotLabel(f.evidence.slot)}${f.evidence.page ? `, page ${f.evidence.page}` : ""} — ` : "Details: "}“{plainFinding(f.evidence.snippet)}”
                          </p>
                        )}
                        <p className="mt-1 text-sm text-soft">Vendor sees: {f.vendor_message ? `“${f.vendor_message}”` : "nothing (internal only)"}</p>
                      </div>
                    ))}
                    {TERMINAL.has(s.status) && s.output != null && (
                      <DevOnly>
                        <details className="hv-gradient rounded-2xl p-3 text-sm">
                          <summary className="cursor-pointer text-[#3F3F3F]">Dev · stage output</summary>
                          <pre className="mt-2 max-h-80 overflow-auto rounded-xl bg-white p-3 font-mono">{JSON.stringify(s.output, null, 2)}</pre>
                        </details>
                      </DevOnly>
                    )}
                    {!TERMINAL.has(s.status) && <p className="text-sm text-soft">No result yet.</p>}
                    {TERMINAL.has(s.status) && !stageFindings.length && <p className="text-sm text-soft">Nothing found at this stage.</p>}
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
