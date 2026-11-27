import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { LiveRunView, type FindingRow, type RunRow, type StageRow } from "./live-run-view";

/**
 * Live run view (CLAUDE.md Section 14): server renders the current state through RLS, then the
 * client subscribes to Supabase Realtime and lights stages up as they finish. `?replay=1`
 * opens a completed run in replay mode.
 */
export default async function RunPage({ params, searchParams }: PageProps<"/reviewer/runs/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: run } = await supabase
    .from("runs")
    .select("id, status, decision, trigger, config_version, started_at, finished_at, duration_ms, due_at, sla_tier, submissions!inner(version, vendors!inner(legal_name, gstin, status, priority_score))")
    .eq("id", id)
    .maybeSingle();
  if (!run) notFound();

  const [{ data: stages }, { data: findings }] = await Promise.all([
    supabase.from("run_stages").select("order, key, label, status, summary, output, started_at, finished_at").eq("run_id", id).order("order"),
    supabase.from("findings").select("id, stage_key, check_code, severity, field, expected, actual, evidence, internal_message, vendor_message, created_at").eq("run_id", id).order("created_at"),
  ]);
  const { submissions, ...runRow } = run as typeof run & { submissions: unknown };
  const sub = submissions as unknown as { version: number; vendors: { legal_name: string; gstin: string; status: string; priority_score: number } };

  return (
    <div className="grid gap-6">
      <div>
        <Link href="/reviewer/runs" className="text-sm underline">
          ← Run history
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{sub.vendors.legal_name}</h1>
        <p className="text-sm text-muted-foreground">
          <span className="font-mono">{sub.vendors.gstin}</span> · submission v{sub.version} · vendor status {sub.vendors.status.replace("_", " ")} · priority {sub.vendors.priority_score}
        </p>
      </div>
      <LiveRunView
        runId={id}
        initialRun={runRow as RunRow}
        initialStages={(stages ?? []) as StageRow[]}
        initialFindings={(findings ?? []) as FindingRow[]}
        autoReplay={sp.replay === "1"}
      />
    </div>
  );
}
