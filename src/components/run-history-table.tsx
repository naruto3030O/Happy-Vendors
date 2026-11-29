import Link from "next/link";
import { formatDuration, OUTCOME_LABEL, outcomeOf, type RunRec } from "@/lib/dashboard/metrics";

const OUTCOME_DOT: Record<string, string> = {
  approved: "bg-[#0ca30c]",
  pending: "bg-[#fab219]",
  needs_review: "bg-[#ec835a]",
  rejected: "bg-[#d03b3b]",
  in_progress: "bg-brand",
  failed: "bg-zinc-500",
};

export function OutcomeLabel({ outcome }: { outcome: keyof typeof OUTCOME_LABEL }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className={`size-2 rounded-full ${OUTCOME_DOT[outcome]}`} />
      {OUTCOME_LABEL[outcome]}
    </span>
  );
}

export function RunHistoryTable({ runs, empty }: { runs: (RunRec & { version?: number })[]; empty?: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th className="py-2 pr-4 font-medium">Started (IST)</th>
            <th className="pr-4 font-medium">Vendor</th>
            <th className="pr-4 font-medium">Outcome</th>
            <th className="pr-4 font-medium">Run</th>
            <th className="pr-4 text-right font-medium">Priority</th>
            <th className="pr-4 text-right font-medium">Duration</th>
            <th className="font-medium" />
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className="border-b last:border-0 hover:bg-muted/40">
              <td className="py-2 pr-4 whitespace-nowrap">
                {new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}
              </td>
              <td className="pr-4">
                <Link href={`/reviewer/runs/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                  {r.vendor.legal_name ?? "—"}
                </Link>
                <div className="font-mono text-xs text-muted-foreground">{r.vendor.gstin}</div>
              </td>
              <td className="pr-4">
                <OutcomeLabel outcome={outcomeOf(r)} />
              </td>
              <td className="pr-4 text-xs text-muted-foreground whitespace-nowrap">
                {r.status} · {r.trigger}
                {r.version ? ` · v${r.version}` : ""}
              </td>
              <td className="pr-4 text-right tabular-nums">{r.vendor.priority_score}</td>
              <td className="pr-4 text-right tabular-nums">{formatDuration(r.duration_ms)}</td>
              <td className="whitespace-nowrap text-xs">
                <Link href={`/reviewer/runs/${r.id}`} className="font-medium text-link underline underline-offset-4">
                  {r.status === "running" || r.status === "queued" ? "Watch live" : "Open"}
                </Link>
                {r.status === "completed" && (
                  <Link href={`/reviewer/runs/${r.id}?replay=1`} className="ml-3 underline">
                    Replay
                  </Link>
                )}
              </td>
            </tr>
          ))}
          {!runs.length && (
            <tr>
              <td colSpan={7} className="py-8 text-center text-muted-foreground">
                {empty ?? "No runs match."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
