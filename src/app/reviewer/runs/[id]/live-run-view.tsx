"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { LiveBadge } from "@/components/realtime-refresh";
import { formatDuration } from "@/lib/dashboard/metrics";

export type StageRow = {
  order: number;
  key: string;
  label: string;
  status: "waiting" | "running" | "passed" | "warning" | "failed" | "skipped";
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
  waiting: { icon: "○", text: "Waiting", ring: "border-border", dot: "bg-muted text-muted-foreground" },
  running: { icon: "◐", text: "Running", ring: "border-sky-500", dot: "bg-sky-600 text-white" },
  passed: { icon: "✓", text: "Passed", ring: "border-emerald-600/50", dot: "bg-emerald-600 text-white" },
  warning: { icon: "!", text: "Needs review", ring: "border-amber-500/60", dot: "bg-amber-500 text-black" },
  failed: { icon: "✕", text: "Failed", ring: "border-red-600/60", dot: "bg-red-600 text-white" },
  skipped: { icon: "–", text: "Skipped", ring: "border-border", dot: "bg-muted text-muted-foreground" },
};
const SEV: Record<FindingRow["severity"], string> = {
  blocker: "bg-red-600 text-white",
  fixable: "bg-amber-500 text-black",
  review: "bg-sky-600 text-white",
  info: "bg-muted text-muted-foreground",
};
const TERMINAL = new Set(["passed", "warning", "failed", "skipped"]);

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
}) {
  const { runId } = props;
  const [run, setRun] = useState(props.initialRun);
  const [stages, setStages] = useState(props.initialStages);
  const [findings, setFindings] = useState(props.initialFindings);
  const [conn, setConn] = useState<"connecting" | "live" | "offline">("connecting");
  const [now, setNow] = useState(() => Date.now());
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [announce, setAnnounce] = useState("");
  // ?replay=1 on a finished run starts replaying immediately.
  const [replay, setReplay] = useState<Replay | null>(() =>
    props.autoReplay && (props.initialRun.status === "completed" || props.initialRun.status === "failed") && props.initialStages.length
      ? { index: 0, playing: true, speed: 1 }
      : null,
  );

  const ordered = useMemo(() => [...stages].sort((a, b) => a.order - b.order), [stages]);
  const replayPlaying = !!replay?.playing && replay.index < ordered.length;

  const snapshot = useCallback(async () => {
    const supabase = createClient();
    const [r, s, f] = await Promise.all([
      supabase.from("runs").select(RUN_COLS).eq("id", runId).single(),
      supabase.from("run_stages").select(STAGE_COLS).eq("run_id", runId).order("order"),
      supabase.from("findings").select(FINDING_COLS).eq("run_id", runId).order("created_at"),
    ]);
    if (r.data) setRun(r.data as RunRow);
    if (s.data) setStages(s.data as StageRow[]);
    if (f.data) setFindings(f.data as FindingRow[]);
  }, [runId]);

  // ── Realtime subscription (RLS applies: only staff receive run_stages / findings events).
  useEffect(() => {
    const supabase = createClient();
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
          setConn("live");
          void snapshot(); // anything that changed between server render and subscribe
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setConn("offline");
      });
    return () => {
      supabase.removeChannel(ch);
    };
  }, [runId, snapshot]);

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
  const canReplay = run.status === "completed" || run.status === "failed";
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
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <LiveBadge state={conn} />
        <span>
          Run <strong>{replay ? "replay" : run.status}</strong> · {done}/{ordered.length || 14} stages
          {!replay && totalMs !== null ? ` · ${formatDuration(totalMs)}` : ""}
        </span>
        <span className="text-muted-foreground">
          {run.trigger} · rules v{run.config_version ?? "?"}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {canReplay && !replay && (
            <button className="rounded border px-3 py-1" onClick={() => setReplay({ index: 0, playing: true, speed: 1 })}>
              ▶ Replay run
            </button>
          )}
          {replay && (
            <>
              <button className="rounded border px-3 py-1" onClick={() => setReplay((r) => (r ? { ...r, playing: !replayPlaying } : r))} disabled={replay.index >= ordered.length}>
                {replay.index >= ordered.length ? "✓ Replay finished" : replayPlaying ? "❚❚ Pause" : "▶ Resume"}
              </button>
              <button className="rounded border px-3 py-1" onClick={() => setReplay({ index: 0, playing: true, speed: replay.speed })}>
                ↺ Restart
              </button>
              <button className="rounded border px-3 py-1" onClick={() => setReplay((r) => (r ? { ...r, speed: r.speed === 4 ? 1 : ((r.speed * 2) as 2 | 4) } : r))}>
                {replay.speed}× speed
              </button>
              <button className="rounded border px-3 py-1" onClick={() => setReplay(null)}>
                ✕ Exit replay
              </button>
            </>
          )}
        </div>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={ordered.length || 14} aria-valuenow={done} aria-label="Stages complete">
        <div className="h-full rounded-full bg-sky-600 transition-[width] duration-500" style={{ width: `${(done / (ordered.length || 14)) * 100}%` }} />
      </div>

      {injection && (
        // E11: a document tried to instruct the system. Decisions are made in code, so it had no effect —
        // but a human must look, and this case can never be auto-approved.
        <div role="alert" className="rounded-lg border-2 border-red-700 bg-red-50 p-3 text-sm text-red-900">
          <p className="font-semibold">⚠ A document contains instructions aimed at the AI or the reviewer</p>
          <p className="mt-1">
            “{injection.evidence?.snippet ?? (injection.internal_message ?? "").slice(0, 160)}”{injection.evidence?.slot ? ` — in the ${injection.evidence.slot.replace(/_/g, " ")}` : ""}. It was
            ignored: the AI only reads documents and every decision is made by rules in code. This case is never auto-approved.
          </p>
        </div>
      )}

      {decisionOut?.recommendation && (
        <div className="rounded-lg border p-3 text-sm">
          <p>
            <strong>Decision:</strong> {run.decision ?? decisionOut.runDecision} · <strong>AI recommends:</strong> {decisionOut.recommendation.toUpperCase()}
            {decisionOut.assignedTo?.full_name ? ` · assigned to ${decisionOut.assignedTo.full_name}` : ""}
            {decisionOut.dueAt ? ` · due ${new Date(decisionOut.dueAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST` : ""}
          </p>
          {decisionOut.reasons?.length ? <p className="mt-1 text-muted-foreground">{decisionOut.reasons.join(" ")}</p> : null}
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      <ol className="relative grid gap-2">
        {view.map((s) => {
          const meta = STATUS_META[s.status];
          const ms = stageMs(s, now);
          const stageFindings = revealed.has(s.key) ? findings.filter((f) => f.stage_key === s.key) : [];
          const flashing = flash[s.key] && now - flash[s.key] < 1500;
          return (
            <li
              key={s.key}
              className={`rounded-lg border-l-4 border bg-card p-3 transition-colors duration-700 ${meta.ring} ${flashing ? "bg-sky-500/10" : ""} ${s.status === "waiting" ? "opacity-60" : ""}`}
            >
              <details>
                <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span aria-hidden className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${meta.dot} ${s.status === "running" ? "motion-safe:animate-pulse" : ""}`}>
                    {meta.icon}
                  </span>
                  <span className="font-medium">
                    {s.order}. {s.label}
                  </span>
                  <span className="text-xs text-muted-foreground">{meta.text}</span>
                  {ms !== null && <span className="font-mono text-xs text-muted-foreground">{formatDuration(ms)}</span>}
                  {stageFindings.length > 0 && <span className="text-xs">· {stageFindings.length} finding{stageFindings.length === 1 ? "" : "s"}</span>}
                  {s.summary && <span className="basis-full pl-9 text-sm text-muted-foreground">{s.summary}</span>}
                </summary>
                <div className="mt-3 grid gap-2 pl-9">
                  {stageFindings.map((f) => (
                    <div key={f.id} className="rounded border p-2 text-sm">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${SEV[f.severity]}`}>{f.severity}</span>
                        <code className="text-xs">{f.check_code}</code>
                        {f.field && <span className="text-xs text-muted-foreground">field: {f.field}</span>}
                      </p>
                      <p className="mt-1">{f.internal_message}</p>
                      {(f.expected || f.actual) && (
                        <p className="mt-1 font-mono text-xs">
                          expected: {f.expected ?? "—"} · actual: {f.actual ?? "—"}
                        </p>
                      )}
                      {f.evidence?.snippet && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Evidence ({f.evidence.slot ?? "document"}
                          {f.evidence.page ? ` p.${f.evidence.page}` : ""}): “{f.evidence.snippet}”
                        </p>
                      )}
                      <p className="mt-1 text-xs text-muted-foreground">Vendor sees: {f.vendor_message || "(nothing)"}</p>
                    </div>
                  ))}
                  {TERMINAL.has(s.status) && s.output != null && (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-muted-foreground">Stage output</summary>
                      <pre className="mt-1 max-h-80 overflow-auto rounded bg-muted p-2">{JSON.stringify(s.output, null, 2)}</pre>
                    </details>
                  )}
                  {!TERMINAL.has(s.status) && <p className="text-xs text-muted-foreground">No output yet.</p>}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
