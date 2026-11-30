import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { loadDashboard } from "@/lib/dashboard/load";
import { formatDuration } from "@/lib/dashboard/metrics";
import { requesterStats } from "@/lib/invites/service";
import { daysAgoIso } from "@/lib/time";
import { SlaSweepButton } from "./sla-sweep-button";
import { DevOnly } from "@/components/hv/dev-mode";
import { AUTONOMY_LABEL } from "@/lib/labels";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { RunHistoryTable } from "@/components/run-history-table";
import { PageTitle } from "@/components/hv/ui";
import {
  LaneSplit,
  OpenCasesTable,
  OutcomeTiles,
  Panel,
  PendingAgeingPanel,
  RunsOverTimeChart,
  StatRow,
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
    <div className="grid gap-10">
      <div className="flex flex-wrap items-end gap-4">
        <PageTitle green="dashboard" sub={<>How onboarding is going: what was decided, how fast, and where cases wait. Last {d.days} days · {d.totals.runs} runs · {AUTONOMY_LABEL[String(autonomy?.value ?? "assist")] ?? "A person confirms every decision"}<DevOnly> · rules v{rules?.version ?? "?"} · checklist v{checklist?.version ?? "?"}</DevOnly></>}>
          Admin
        </PageTitle>
        <div className="ml-auto">
          <RealtimeRefresh channel="admin-dashboard" subs={[{ table: "runs" }]} debounceMs={800} />
        </div>
      </div>

      <OutcomeTiles counts={d.byOutcome} />

      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
        <Panel title="Applications checked · last 14 days">
          <RunsOverTimeChart days={d.overTime} />
        </Panel>
        <Panel title="Decided by rules or by a person">
          <LaneSplit {...d.lanes} />
        </Panel>
        <Panel title="Time to decision by priority">
          <TimeToDecisionPanel t={d.timeToDecision} />
        </Panel>
        <Panel title="Checks that fail most">
          <TopChecks checks={d.topChecks} />
        </Panel>
        <Panel title="Waiting for a reviewer">
          <OpenCasesTable cases={d.openCases.slice(0, 6)} names={names} now={d.now} />
        </Panel>
        <Panel title="Waiting on vendors">
          <PendingAgeingPanel items={d.pending.items} buckets={d.pending.buckets} />
        </Panel>
      </div>

      <Panel title="Reviewers and deadlines" action={<SlaSweepButton />}>
        <StatRow
          items={[
            { label: "Open cases with a person", value: d.openCases.length },
            { label: "Past deadline (open)", value: breached, hint: breached ? "Open the case to reassign" : "All within the deadline" },
            { label: "Decided on time", value: d.sla.pct === null ? "—" : `${d.sla.pct} %`, hint: `${d.sla.onTime} of ${d.sla.decided} decisions` },
            { label: "Average time with a person", value: formatDuration(d.sla.avgInReviewMs) },
          ]}
        />
        {d.sla.lateByReviewer.length > 0 && (
          <p className="mt-4 text-base text-soft">Late decisions: {d.sla.lateByReviewer.map((l) => `${names[l.assignedTo ?? ""] ?? "Unassigned"} ${l.late}`).join(", ")}</p>
        )}
        <ul className="mt-4 grid text-base">
          {d.workload.map((w) => (
            <li key={w.assignedTo ?? "none"} className="flex justify-between border-t border-[#E6E6E6] py-2">
              <span>{w.name}</span>
              <span className="text-soft tabular-nums">
                {w.open} open{w.breached ? ` · ${w.breached} past deadline` : ""}
              </span>
            </li>
          ))}
          {!d.workload.length && <li className="text-lg text-ink/90">No open cases.</li>}
        </ul>
      </Panel>

      <Panel title="Requests per requester · 90 days" action={<Link href="/admin/invites" className="text-base font-medium text-link underline underline-offset-4">All vendor invites</Link>}>
        {perRequester.length === 0 ? (
          <p className="text-lg text-ink/90 md:text-xl">No vendor invites yet.</p>
        ) : (
          <table className="w-full text-base">
            <thead className="text-left text-sm text-soft">
              <tr><th className="py-1 pr-2 font-medium">Requester</th><th className="py-1 pr-2 text-right font-medium">Invites sent</th><th className="py-1 pr-2 text-right font-medium">Marked urgent</th><th className="py-1 text-right font-medium">Average lead time</th></tr>
            </thead>
            <tbody>
              {perRequester.map((r) => (
                <tr key={r.requestedBy} className="border-t border-[#E6E6E6]">
                  <td className="py-2 pr-2">{staffName(r.requestedBy)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{r.sent}</td>
                  <td className={`py-2 pr-2 text-right tabular-nums ${r.urgentPct >= 50 ? "font-medium text-[#9A5B00]" : ""}`}>{r.urgentPct} %</td>
                  <td className="py-2 text-right tabular-nums">{r.avgLeadDays} days</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-sm text-soft">A requester who marks most invites urgent, or always leaves little lead time, is worth a conversation: urgency moves vendors up the queue.</p>
      </Panel>

      <Panel title="Recent runs" action={<Link href="/reviewer/runs" className="text-base font-medium text-link underline underline-offset-4">All runs</Link>}>
        <RunHistoryTable runs={d.runs.slice(0, 10)} empty="No runs yet." />
      </Panel>
    </div>
  );
}
