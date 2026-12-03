import Link from "next/link";
import { checkLabel, vendorStatusLabel } from "@/lib/labels";
import { formatGstinForDisplay, sanitizeId } from "@/lib/validators";
import { OUTCOME_LABEL, outcomeOf, reviewDecisions, type ReviewRec, type RunRec } from "@/lib/dashboard/metrics";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { LiveRunView, type FindingRow, type RunRow, type StageRow } from "@/components/review/live-run-view";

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
    .select("id, status, decision, trigger, config_version, started_at, finished_at, duration_ms, due_at, sla_tier, submissions!inner(version, sub_name:form_data->>legal_name, sub_gstin:form_data->>gstin, vendors!inner(id, legal_name, gstin, status, priority_score))")
    .eq("id", id)
    .maybeSingle();
  if (!run) notFound();

  const { submissions, ...runRow } = run as typeof run & { submissions: unknown };
  const sub = submissions as unknown as { version: number; sub_name: string | null; sub_gstin: string | null; vendors: { id: string; legal_name: string; gstin: string; status: string; priority_score: number } };
  // What THIS run checked: the name and GSTIN of its own submission (a later version may differ).
  const name = sub.sub_name || sub.vendors.legal_name;
  const gstin = sub.sub_gstin || sub.vendors.gstin;

  const [{ data: stages }, { data: findings }, { data: flags }, { data: reviews }] = await Promise.all([
    supabase.from("run_stages").select("order, key, label, status, summary, output, started_at, finished_at").eq("run_id", id).order("order"),
    supabase.from("findings").select("id, stage_key, check_code, severity, field, expected, actual, evidence, internal_message, vendor_message, created_at").eq("run_id", id).order("created_at"),
    // Staff-only (RLS): open risk flags on this vendor, e.g. E3 "bank account also used by another vendor".
    supabase.from("risk_flags").select("id, code, note, run_id, created_at").eq("vendor_id", sub.vendors.id).eq("resolved", false).order("created_at", { ascending: false }),
    supabase.from("reviews").select("run_id, decision, created_at").eq("run_id", id),
  ]);
  const outcome = outcomeOf(runRow as unknown as RunRec, reviewDecisions((reviews ?? []) as ReviewRec[]).get(id));

  return (
    <div className="grid gap-6">
      <div>
        <div className="flex flex-wrap gap-4 text-sm">
          <Link href="/reviewer/runs" className="font-medium text-link underline underline-offset-4">← Run history</Link>
          <Link href={`/reviewer/cases/${id}`} className="font-medium underline">Open the case (documents, checklist, decision) →</Link>
        </div>
        <h1 className="mt-3 text-3xl leading-tight font-semibold tracking-tight text-ink md:text-5xl">{name}</h1>
        <p className="mt-2 text-base text-soft md:text-lg">
          <span className="tracking-wider text-ink">{gstin ? formatGstinForDisplay(sanitizeId(gstin)) : "—"}</span> · version {sub.version} · priority {sub.vendors.priority_score}
        </p>
        {/* This run's own outcome, and where the application stands now — as in run history. */}
        <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-base md:text-lg">
          <span>This run: <strong className="font-semibold text-ink">{OUTCOME_LABEL[outcome]}</strong></span>
          <span className="text-soft">Application now: {vendorStatusLabel(sub.vendors.status)}</span>
        </p>
      </div>
      {!!flags?.length && (
        <div role="alert" className="border-l-4 border-[#E08A00] py-1 pl-4 text-base text-ink">
          <p className="font-semibold">Risk flag{flags.length > 1 ? "s" : ""} on this vendor — re-check before approving or paying</p>
          <ul className="mt-1 list-disc pl-5">
            {flags.map((f) => (
              <li key={f.id}>
                {checkLabel(f.code)} — {f.note}{" "}
                {f.run_id && f.run_id !== id ? (
                  <Link className="font-medium text-link underline underline-offset-4" href={`/reviewer/runs/${f.run_id}`}>
                    open the run that raised it
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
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
