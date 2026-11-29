import Link from "next/link";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { RunHistoryTable } from "@/components/run-history-table";
import { loadRunHistory, type RunFilters } from "@/lib/dashboard/load";
import { PageTitle } from "@/components/hv/ui";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Run history with filters (status, decision, IST date range, vendor). Live: re-renders on run changes. */
export default async function RunsPage({ searchParams }: PageProps<"/reviewer/runs">) {
  const sp = await searchParams;
  const filters: RunFilters = { status: one(sp.status), decision: one(sp.decision), from: one(sp.from), to: one(sp.to), q: one(sp.q) };
  const runs = await loadRunHistory(filters);
  const active = Object.values(filters).some(Boolean);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <PageTitle green="history">Run</PageTitle>
        <RealtimeRefresh channel="runs-history" subs={[{ table: "runs" }]} />
      </div>

      <form className="flex flex-wrap items-end gap-3 text-sm" method="get">
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">Vendor or GSTIN</span>
          <input name="q" defaultValue={filters.q} placeholder="e.g. Sharma" className="w-48 h-11 rounded-xl border border-line bg-white px-3" />
        </label>
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">Status</span>
          <select name="status" defaultValue={filters.status ?? ""} className="h-11 rounded-xl border border-line bg-white px-3">
            <option value="">Any</option>
            <option value="queued">Queued</option>
            <option value="running">Running</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">Engine decision</span>
          <select name="decision" defaultValue={filters.decision ?? ""} className="h-11 rounded-xl border border-line bg-white px-3">
            <option value="">Any</option>
            <option value="approved">Approved</option>
            <option value="pending">Pending</option>
            <option value="needs_review">Needs review</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">From (IST)</span>
          <input type="date" name="from" defaultValue={filters.from} className="h-11 rounded-xl border border-line bg-white px-3" />
        </label>
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">To (IST)</span>
          <input type="date" name="to" defaultValue={filters.to} className="h-11 rounded-xl border border-line bg-white px-3" />
        </label>
        <button className="h-11 rounded-full bg-ink px-7 text-white hover:bg-black">Filter</button>
        {active && (
          <Link href="/reviewer/runs" className="py-1 underline">
            Clear
          </Link>
        )}
      </form>

      <p className="text-xs text-muted-foreground">
        {runs.length} run{runs.length === 1 ? "" : "s"}
        {runs.length === 100 ? " (latest 100 shown — narrow the filters)" : ""}
      </p>
      <RunHistoryTable
        runs={runs}
        empty={
          active ? (
            "No runs match these filters."
          ) : (
            <>
              No runs yet. Try <code>npm run run:fixture F1</code> or submit from the vendor portal.
            </>
          )
        }
      />
    </div>
  );
}
