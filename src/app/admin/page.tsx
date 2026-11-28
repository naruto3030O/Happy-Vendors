import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { loadDashboard } from "@/lib/dashboard/load";
import { formatDuration } from "@/lib/dashboard/metrics";
import { requesterStats } from "@/lib/invites/service";
import { daysAgoIso } from "@/lib/time";
import { SlaSweepButton } from "./sla-sweep-button";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { RunHistoryTable } from "@/components/run-history-table";
import {
  LaneSplit,
  OpenCasesTable,
  OutcomeTiles,
  Panel,
  PendingAgeingPanel,
  RunsOverTimeChart,
  Stat,
  TimeToDecisionPanel,
  TopChecks,
} from "@/components/dashboard/widgets";

/** Admin dashboard (CLAUDE.md Section 14): live, every number from metrics.ts (unit-tested). */
export default async function AdminDashboard() {
  const d = await loadDashboard({ days: 30, chartDays: 14 });
  const supabase = await createClient();
  const [{ data: rules }, { data: checklist }, { data: autonomy }, { data: invites }] = await Promise.all([
    supabase.from("rules_config").select("version").eq("is_active", true).maybeSingle(),
    supabase.from("checklist_config").select("version").eq("is_active", true).maybeSingle(),
    supabase.from("settings").select("value").eq("key", "autonomy_level").maybeSingle(),
    supabase.from("vendor_invites").select("requested_by, created_at, needed_by, urgent_justification").gte("created_at", daysAgoIso(90)),
  ]);
  const perRequester = requesterStats((invites ?? []) as Parameters<typeof requesterStats>[0]);
  const staffName = (id: string) => d.staff.find((s) => s.id === id)?.full_name ?? "—";
  const names = Object.fromEntries(d.staff.map((s) => [s.id, s.full_name ?? s.email ?? "—"]));
  const breached = d.openCases.filter((c) => c.sla === "breached").length;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Admin dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Last {d.days} days · {d.totals.runs} runs · autonomy <code>{String(autonomy?.value ?? "assist")}</code> · rules v{rules?.version ?? "?"} · checklist v{checklist?.version ?? "?"}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <RealtimeRefresh channel="admin-dashboard" subs={[{ table: "runs" }]} debounceMs={800} />
          <Link href="/reviewer/runs" className="underline">
            Run history →
          </Link>
        </div>
      </div>

      <OutcomeTiles counts={d.byOutcome} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Runs over time (last 14 days, IST)" className="lg:col-span-2">
          <RunsOverTimeChart days={d.overTime} />
        </Panel>
        <Panel title="Automatic vs human">
          <LaneSplit {...d.lanes} />
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Average time to decision — overall and by priority tier (the fast lane should be faster)">
          <TimeToDecisionPanel t={d.timeToDecision} />
        </Panel>
        <Panel title="Top failing checks">
          <TopChecks checks={d.topChecks} />
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Pending ageing (waiting on vendor)">
          <PendingAgeingPanel items={d.pending.items} buckets={d.pending.buckets} />
        </Panel>
        <Panel title="Reviewer workload and SLA" action={<SlaSweepButton />}>
          <div className="mb-3 grid grid-cols-2 gap-3">
            <Stat label="Open human cases" value={d.openCases.length} />
            <Stat label="SLA breached (open)" value={breached} hint={breached ? "Open the case to reassign" : "All within SLA"} />
            <Stat label="Decided on time" value={d.sla.pct === null ? "—" : `${d.sla.pct} %`} hint={`${d.sla.onTime} of ${d.sla.decided} human decisions`} />
            <Stat label="Avg. time in human review" value={formatDuration(d.sla.avgInReviewMs)} />
          </div>
          {d.sla.lateByReviewer.length > 0 && (
            <p className="mb-2 text-xs text-muted-foreground">Late decisions: {d.sla.lateByReviewer.map((l) => `${names[l.assignedTo ?? ""] ?? "Unassigned"} ${l.late}`).join(", ")}</p>
          )}
          <ul className="grid gap-1 text-sm">
            {d.workload.map((w) => (
              <li key={w.assignedTo ?? "none"} className="flex justify-between border-t pt-1">
                <span>{w.name}</span>
                <span className="tabular-nums text-muted-foreground">
                  {w.open} open{w.breached ? ` · ${w.breached} breached` : ""}
                </span>
              </li>
            ))}
            {!d.workload.length && <li className="text-muted-foreground">No open cases.</li>}
          </ul>
        </Panel>
        <Panel title="Waiting for a reviewer">
          <OpenCasesTable cases={d.openCases.slice(0, 6)} names={names} now={d.now} />
        </Panel>
      </div>

      <Panel title="Vendor requests per requester (last 90 days)" action={<Link href="/admin/invites" className="text-xs underline">All invites →</Link>}>
        {perRequester.length === 0 ? (
          <p className="text-sm text-muted-foreground">No vendor invites yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-1 pr-2 font-medium">Requester</th><th className="py-1 pr-2 text-right font-medium">Invites sent</th><th className="py-1 pr-2 text-right font-medium">Marked urgent</th><th className="py-1 text-right font-medium">Avg. need-by lead time</th></tr>
            </thead>
            <tbody>
              {perRequester.map((r) => (
                <tr key={r.requestedBy} className="border-t">
                  <td className="py-1 pr-2">{staffName(r.requestedBy)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{r.sent}</td>
                  <td className={`py-1 pr-2 text-right tabular-nums ${r.urgentPct >= 50 ? "font-medium text-amber-700" : ""}`}>{r.urgentPct} %</td>
                  <td className="py-1 text-right tabular-nums">{r.avgLeadDays} days</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-muted-foreground">A requester who marks most invites urgent, or always leaves little lead time, is worth a conversation: urgency moves vendors up the queue.</p>
      </Panel>

      <Panel
        title="Recent runs"
        action={
          <Link href="/reviewer/runs" className="text-xs underline">
            Filter all runs →
          </Link>
        }
      >
        <RunHistoryTable runs={d.runs.slice(0, 10)} empty={<>No runs yet. Try <code>npm run run:fixture F1</code>.</>} />
      </Panel>
    </div>
  );
}
