import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const ICON: Record<string, string> = { waiting: "○", running: "◐", passed: "✔", warning: "▲", failed: "✖", skipped: "–" };
const SEV_CLASS: Record<string, string> = {
  blocker: "text-red-700 dark:text-red-400",
  fixable: "text-amber-700 dark:text-amber-400",
  review: "text-sky-700 dark:text-sky-400",
  info: "text-muted-foreground",
};

/**
 * Plain run detail (Phase 3): stages, findings with evidence, decision. Auto-refreshes while running.
 * Phase 4 replaces the refresh with a Realtime-driven live timeline.
 */
export default async function RunPage({ params }: PageProps<"/reviewer/runs/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: run } = await supabase
    .from("runs")
    .select("id, status, decision, trigger, config_version, started_at, finished_at, duration_ms, due_at, sla_tier, submissions!inner(version, form_data, vendors!inner(legal_name, gstin, status, priority_score, priority_reasons))")
    .eq("id", id)
    .maybeSingle();
  if (!run) notFound();

  const [{ data: stages }, { data: findings }] = await Promise.all([
    supabase.from("run_stages").select("order, key, label, status, summary, output, started_at, finished_at").eq("run_id", id).order("order"),
    supabase.from("findings").select("id, stage_key, check_code, severity, field, expected, actual, evidence, internal_message, vendor_message").eq("run_id", id).order("created_at"),
  ]);
  const sub = run.submissions as unknown as { version: number; vendors: { legal_name: string; gstin: string; status: string; priority_score: number } };
  const live = run.status === "running" || run.status === "queued";
  const decision = stages?.find((s) => s.key === "decision")?.output as { recommendation?: string; reasons?: string[]; assignedTo?: { full_name?: string } } | null;

  return (
    <div className="grid gap-6">
      {live && <meta httpEquiv="refresh" content="2" />}
      <div>
        <Link href="/reviewer/runs" className="text-sm underline">
          ← All runs
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{sub.vendors.legal_name}</h1>
        <p className="font-mono text-sm text-muted-foreground">{sub.vendors.gstin}</p>
        <p className="mt-2 text-sm">
          Run <strong>{run.status}</strong> · submission v{sub.version} · {run.trigger} · rules v{run.config_version ?? "?"}
          {run.duration_ms ? ` · ${(run.duration_ms / 1000).toFixed(1)} s` : ""}
        </p>
        {decision?.recommendation && (
          <p className="mt-2 rounded border p-3 text-sm">
            <strong>Decision:</strong> {run.decision} · <strong>AI recommends:</strong> {decision.recommendation.toUpperCase()}
            {decision.assignedTo?.full_name ? ` · assigned to ${decision.assignedTo.full_name}` : ""}
            {run.due_at ? ` · due ${new Date(run.due_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST` : ""}
            <br />
            <span className="text-muted-foreground">{decision.reasons?.join(" ")}</span>
          </p>
        )}
      </div>

      <section>
        <h2 className="mb-2 font-semibold">Stages</h2>
        <ol className="grid gap-2">
          {(stages ?? []).map((s) => {
            const ms = s.started_at && s.finished_at ? new Date(s.finished_at).getTime() - new Date(s.started_at).getTime() : null;
            return (
              <li key={s.key} className="rounded border p-3 text-sm">
                <details>
                  <summary className="cursor-pointer">
                    <span aria-hidden>{ICON[s.status]}</span> {s.order}. <strong>{s.label}</strong> — {s.status}
                    {ms !== null ? ` · ${ms} ms` : ""}
                    {s.summary ? <span className="text-muted-foreground"> · {s.summary}</span> : null}
                  </summary>
                  <pre className="mt-2 max-h-80 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(s.output, null, 2)}</pre>
                </details>
              </li>
            );
          })}
        </ol>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Findings ({findings?.length ?? 0})</h2>
        {!findings?.length && <p className="text-sm text-muted-foreground">No findings — every check passed.</p>}
        <ul className="grid gap-2">
          {(findings ?? []).map((f) => (
            <li key={f.id} className="rounded border p-3 text-sm">
              <p>
                <strong className={SEV_CLASS[f.severity]}>{f.severity.toUpperCase()}</strong> · {f.check_code} · stage {f.stage_key}
                {f.field ? ` · field ${f.field}` : ""}
              </p>
              <p className="mt-1">{f.internal_message}</p>
              {(f.expected || f.actual) && (
                <p className="mt-1 font-mono text-xs">
                  expected: {f.expected ?? "—"} · actual: {f.actual ?? "—"}
                </p>
              )}
              {f.evidence?.snippet && <p className="mt-1 text-xs text-muted-foreground">Evidence: “{f.evidence.snippet}” ({f.evidence.slot ?? ""} p.{f.evidence.page ?? "?"})</p>}
              <p className="mt-1 text-xs text-muted-foreground">Vendor sees: {f.vendor_message || "(nothing)"}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
