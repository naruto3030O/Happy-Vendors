import Link from "next/link";
import { formatDuration, OUTCOME_LABEL, outcomeOf, type Outcome, type RunRec } from "@/lib/dashboard/metrics";
import { vendorStatusLabel } from "@/lib/labels";
import type { FinalDecision } from "@/lib/dashboard/decisions";
import { TRIGGER_LABEL } from "@/lib/labels";
import { formatGstinForDisplay } from "@/lib/validators";
import { DataTable } from "@/components/hv/text";

/** Kept for other screens that show an engine outcome. */
export function OutcomeLabel({ outcome }: { outcome: keyof typeof OUTCOME_LABEL }) {
  return <span className="whitespace-nowrap">{OUTCOME_LABEL[outcome]}</span>;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }) : "");

/** What happened to the application since (who decided it, or what it is waiting for). */
function statusLine(status: string, d: FinalDecision | undefined): string {
  if (status === "approved" || status === "rejected") {
    if (d?.automatic) return `Approved automatically${d.at ? ` · ${day(d.at)}` : ""}`;
    if (d?.by) return `Decided by ${d.by}${d.at ? ` · ${day(d.at)}` : ""}`;
    return "Decided";
  }
  return ""; // the status label already says what it is waiting for
}

/**
 * Every run, newest first. "Outcome" is what THIS run ended in (e.g. Mehta v1 "Sent back for
 * fixes"); the line under it is where the application stands now. Header and rows share one
 * column template.
 */
export function RunHistoryTable({ runs, empty, decisions = {} }: { runs: (RunRec & { version?: number; outcome?: Outcome })[]; empty?: React.ReactNode; decisions?: Record<string, FinalDecision> }) {
  return (
    <DataTable
      rows={runs}
      rowKey={(r) => r.id}
      empty={empty ?? "No runs match."}
      columns={[
        { key: "started", label: "Started (IST)", width: "minmax(0,8.125rem)", render: (r) => new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) },
        {
          key: "vendor",
          label: "Vendor",
          width: "minmax(0,2fr)",
          primary: true,
          render: (r) => (
            <>
              <Link href={`/reviewer/runs/${r.id}`} className="hover:underline">{r.vendor.legal_name ?? "—"}</Link>
              {r.vendor.gstin && <span className="block text-sm font-normal text-soft">{formatGstinForDisplay(r.vendor.gstin)}</span>}
            </>
          ),
        },
        {
          key: "outcome",
          label: "Outcome",
          width: "minmax(0,1.8fr)",
          render: (r) => {
            const outcome = r.outcome ?? outcomeOf(r);
            const line = statusLine(r.vendor.status, decisions[r.vendor.id]);
            return (
              <>
                <span className="font-medium">{OUTCOME_LABEL[outcome]}</span>
                {outcome !== "in_progress" && (
                  <span className="block text-sm text-soft">
                    Application now: {vendorStatusLabel(r.vendor.status)}
                    {line ? ` · ${line}` : ""}
                  </span>
                )}
              </>
            );
          },
        },
        {
          key: "run",
          label: "Run",
          width: "minmax(0,1.2fr)",
          render: (r) => (
            <span className="text-sm text-soft">
              {TRIGGER_LABEL[r.trigger] ?? r.trigger}
              {r.version && r.version > 1 ? ` · version ${r.version}` : ""}

            </span>
          ),
        },
        { key: "priority", label: "Priority", width: "5rem", align: "right", render: (r) => <span className="tabular-nums">{r.vendor.priority_score}</span> },
        { key: "duration", label: "Duration", width: "5.625rem", align: "right", render: (r) => <span className="tabular-nums">{formatDuration(r.duration_ms)}</span> },
        {
          key: "actions",
          label: "Actions",
          width: "9.375rem",
          align: "right",
          render: (r) => (
            <span className="inline-flex gap-4 whitespace-nowrap">
              <Link href={`/reviewer/runs/${r.id}`} className="font-medium text-link underline underline-offset-4">{r.status === "running" || r.status === "queued" ? "Watch live" : "Open"}</Link>
              {r.status === "completed" && <Link href={`/reviewer/runs/${r.id}?replay=1`} className="font-medium text-link underline underline-offset-4">Replay</Link>}
            </span>
          ),
        },
      ]}
    />
  );
}
