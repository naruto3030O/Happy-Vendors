import Link from "next/link";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { RunHistoryTable } from "@/components/run-history-table";
import { DevOnly } from "@/components/hv/dev-mode";
import { btn, PageTitle } from "@/components/hv/ui";
import { loadRunHistory, type RunFilters } from "@/lib/dashboard/load";
import { loadFinalDecisions } from "@/lib/dashboard/decisions";
import { createClient } from "@/lib/supabase/server";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Run history with filters (status, checks' result, IST date range, vendor). Live: re-renders on run changes. */
export default async function RunsPage({ searchParams }: PageProps<"/reviewer/runs">) {
  const sp = await searchParams;
  const filters: RunFilters = { status: one(sp.status), decision: one(sp.decision), from: one(sp.from), to: one(sp.to), q: one(sp.q) };
  const runs = await loadRunHistory(filters);
  const decisions = await loadFinalDecisions(await createClient(), runs.map((r) => r.vendor.id));
  const active = Object.values(filters).some(Boolean);
  const field = "grid gap-1.5";
  const label = "text-sm text-soft";

  return (
    <div className="grid gap-10">
      <div className="flex flex-wrap items-end gap-4">
        <PageTitle green="history" sub="Every time the automated checks ran, newest first. Open one to watch it or replay it stage by stage.">
          Run
        </PageTitle>
        <div className="ml-auto">
          <RealtimeRefresh channel="runs-history" subs={[{ table: "runs" }]} />
        </div>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3 border-b border-dotted border-[#9A9A9A] pb-6">
        <label className={field}>
          <span className={label}>Vendor or GSTIN</span>
          <input name="q" defaultValue={filters.q} placeholder="e.g. Sharma" className="w-56" />
        </label>
        <label className={field}>
          <span className={label}>Run</span>
          <select name="status" defaultValue={filters.status ?? ""}>
            <option value="">Any</option>
            <option value="queued">Queued</option>
            <option value="running">Running</option>
            <option value="completed">Finished</option>
            <option value="failed">Failed</option>
          </select>
        </label>
        <label className={field}>
          <span className={label}>Checks’ result</span>
          <select name="decision" defaultValue={filters.decision ?? ""}>
            <option value="">Any</option>
            <option value="approved">Approved automatically</option>
            <option value="pending">Vendor asked to fix</option>
            <option value="needs_review">Waiting for a reviewer</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <label className={field}>
          <span className={label}>From</span>
          <input type="date" name="from" defaultValue={filters.from} />
        </label>
        <label className={field}>
          <span className={label}>To</span>
          <input type="date" name="to" defaultValue={filters.to} />
        </label>
        <button className={btn("dark", "md", "h-11")}>Filter</button>
        {active && (
          <Link href="/reviewer/runs" className="pb-2.5 text-base font-medium text-link underline underline-offset-4">
            Clear
          </Link>
        )}
      </form>

      <div className="grid gap-3">
        <p className="text-sm text-soft">
          {runs.length} run{runs.length === 1 ? "" : "s"}
          {runs.length === 100 ? " (latest 100 shown — narrow the filters)" : ""}
        </p>
        <RunHistoryTable
          runs={runs}
          decisions={decisions}
          empty={
            active ? (
              "No runs match these filters."
            ) : (
              <>
                No runs yet. Submit an application from the supplier portal.
                <DevOnly> Or run <code>npm run run:fixture F1</code>.</DevOnly>
              </>
            )
          }
        />
      </div>
    </div>
  );
}
