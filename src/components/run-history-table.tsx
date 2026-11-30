import Link from "next/link";
import { formatDuration, OUTCOME_LABEL, type RunRec } from "@/lib/dashboard/metrics";
import type { FinalDecision } from "@/lib/dashboard/decisions";
import { RUN_STATUS_LABEL, TRIGGER_LABEL } from "@/lib/labels";
import { formatGstinForDisplay } from "@/lib/validators";
import { StatusText } from "@/components/hv/status-badge";
import { DataTable } from "@/components/hv/text";

/** Kept for other screens that show an engine outcome. */
export function OutcomeLabel({ outcome }: { outcome: keyof typeof OUTCOME_LABEL }) {
  return <span className="whitespace-nowrap">{OUTCOME_LABEL[outcome]}</span>;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }) : "");

/** The second status line always matches the final state (never "Approved" + "waiting for a reviewer"). */
function statusLine(status: string, d: FinalDecision | undefined): string {
  if (status === "approved" || status === "rejected") {
    if (d?.automatic) return `Approved automatically${d.at ? ` · ${day(d.at)}` : ""}`;
    if (d?.by) return `Decided by ${d.by}${d.at ? ` · ${day(d.at)}` : ""}`;
    return "Decided";
  }
  if (status === "needs_review") return "Waiting for a reviewer";
  if (status === "pending") return "Waiting for the vendor";
  if (status === "processing") return "Checks running";
  return "";
}

/**
 * Every run, newest first. "Status" is where the application stands NOW; the line under it says
 * who decided, or what it is waiting for. Header and rows share one column template.
 */
export function RunHistoryTable({ runs, empty, decisions = {} }: { runs: (RunRec & { version?: number })[]; empty?: React.ReactNode; decisions?: Record<string, FinalDecision> }) {
  return (
    <DataTable
      rows={runs}
      rowKey={(r) => r.id}
      empty={empty ?? "No runs match."}
      columns={[
        { key: "started", label: "Started (IST)", width: "minmax(0,130px)", render: (r) => new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) },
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
          key: "status",
          label: "Status",
          width: "minmax(0,1.6fr)",
          render: (r) => {
            const running = r.status === "running" || r.status === "queued";
            return running ? (
              "Checks running…"
            ) : (
              <>
                <StatusText staff status={r.vendor.status} />
                {statusLine(r.vendor.status, decisions[r.vendor.id]) && <span className="block text-sm text-soft">{statusLine(r.vendor.status, decisions[r.vendor.id])}</span>}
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
              {r.status === "failed" ? ` · ${RUN_STATUS_LABEL.failed}` : ""}
            </span>
          ),
        },
        { key: "priority", label: "Priority", width: "80px", align: "right", render: (r) => <span className="tabular-nums">{r.vendor.priority_score}</span> },
        { key: "duration", label: "Duration", width: "90px", align: "right", render: (r) => <span className="tabular-nums">{formatDuration(r.duration_ms)}</span> },
        {
          key: "actions",
          label: "Actions",
          width: "150px",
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
