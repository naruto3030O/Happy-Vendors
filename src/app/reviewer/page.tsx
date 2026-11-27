import Link from "next/link";
import { getCurrentProfile } from "@/lib/auth/session";
import { loadDashboard } from "@/lib/dashboard/load";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { RunHistoryTable } from "@/components/run-history-table";
import { OpenCasesTable, OutcomeTiles, Panel, Stat } from "@/components/dashboard/widgets";

/** Reviewer dashboard: my queue first, then the team picture. The full priority queue + case view is Phase 7. */
export default async function ReviewerHome() {
  const [profile, d] = await Promise.all([getCurrentProfile(), loadDashboard({ days: 30 })]);
  const names = Object.fromEntries(d.staff.map((s) => [s.id, s.full_name ?? s.email ?? "—"]));
  const mine = d.openCases.filter((c) => c.assignedTo === profile?.id);
  const myBreached = mine.filter((c) => c.sla === "breached").length;
  const myDueSoon = mine.filter((c) => c.sla === "due_soon").length;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Review dashboard</h1>
          <p className="text-sm text-muted-foreground">Cases assigned to you, most urgent first.</p>
        </div>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <RealtimeRefresh channel="reviewer-dashboard" subs={[{ table: "runs" }]} debounceMs={800} />
          <Link href="/reviewer/runs" className="underline">
            Run history →
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Assigned to me" value={mine.length} />
        <Stat label="Due soon" value={myDueSoon} hint="< 20% of SLA left" />
        <Stat label="Breached" value={myBreached} />
        <Stat label="Team: waiting for review" value={d.openCases.length} />
      </div>

      <Panel title="My queue">
        <OpenCasesTable cases={mine} names={names} now={d.now} empty="Nothing assigned to you right now." />
      </Panel>

      <Panel title={`Outcomes (last ${d.days} days)`}>
        <OutcomeTiles counts={d.byOutcome} />
      </Panel>

      <Panel
        title="Recent runs"
        action={
          <Link href="/reviewer/runs" className="text-xs underline">
            Filter all runs →
          </Link>
        }
      >
        <RunHistoryTable runs={d.runs.slice(0, 8)} />
      </Panel>
    </div>
  );
}
