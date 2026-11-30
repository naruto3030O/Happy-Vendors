import Link from "next/link";
import { formatDuration, OUTCOME_LABEL, type RunRec } from "@/lib/dashboard/metrics";
import { decisionLabel, RUN_STATUS_LABEL, TRIGGER_LABEL } from "@/lib/labels";
import { formatGstinForDisplay } from "@/lib/validators";
import { StatusText } from "@/components/hv/status-badge";

/** Kept for other screens that show an engine outcome. */
export function OutcomeLabel({ outcome }: { outcome: keyof typeof OUTCOME_LABEL }) {
  return <span className="whitespace-nowrap">{OUTCOME_LABEL[outcome]}</span>;
}

/**
 * Every run, newest first. "Status" is where the application stands NOW (after any human decision);
 * the second line says what the automated checks concluded for that run.
 */
export function RunHistoryTable({ runs, empty }: { runs: (RunRec & { version?: number })[]; empty?: React.ReactNode }) {
  if (!runs.length) return <p className="py-6 text-lg text-ink/90 md:text-xl">{empty ?? "No runs match."}</p>;
  return (
    <div className="grid">
      <div aria-hidden className="hidden gap-x-6 px-1 pb-2 text-sm text-soft lg:grid lg:grid-cols-[minmax(0,150px)_minmax(0,2fr)_minmax(0,1.6fr)_minmax(0,1.2fr)_70px_90px_auto]">
        <span>Started (IST)</span>
        <span>Vendor</span>
        <span>Status</span>
        <span>Run</span>
        <span className="text-right">Priority</span>
        <span className="text-right">Duration</span>
        <span />
      </div>
      <ul className="grid">
        {runs.map((r) => {
          const inProgress = r.status === "running" || r.status === "queued";
          return (
            <li key={r.id} className="grid gap-x-6 gap-y-1 border-t border-[#E6E6E6] px-1 py-4 text-base lg:grid-cols-[minmax(0,150px)_minmax(0,2fr)_minmax(0,1.6fr)_minmax(0,1.2fr)_70px_90px_auto] lg:items-center">
              <span className="text-sm text-soft lg:text-base lg:text-ink">{new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
              <span className="min-w-0">
                <Link href={`/reviewer/runs/${r.id}`} className="font-medium text-ink hover:underline">{r.vendor.legal_name ?? "—"}</Link>
                {r.vendor.gstin && <span className="block text-sm text-soft">{formatGstinForDisplay(r.vendor.gstin)}</span>}
              </span>
              <span className="min-w-0">
                {inProgress ? <span className="text-ink">Checks running…</span> : <StatusText staff status={r.vendor.status} />}
                {!inProgress && r.decision && <span className="block text-sm text-soft">Checks: {decisionLabel(r.decision)}</span>}
              </span>
              <span className="text-sm text-soft">
                {TRIGGER_LABEL[r.trigger] ?? r.trigger}
                {r.version && r.version > 1 ? ` · version ${r.version}` : ""}
                {r.status !== "completed" && !inProgress ? ` · ${RUN_STATUS_LABEL[r.status] ?? r.status}` : ""}
              </span>
              <span className="tabular-nums lg:text-right"><span className="text-sm text-soft lg:hidden">Priority </span>{r.vendor.priority_score}</span>
              <span className="tabular-nums lg:text-right"><span className="text-sm text-soft lg:hidden">Took </span>{formatDuration(r.duration_ms)}</span>
              <span className="flex gap-4 whitespace-nowrap lg:justify-end">
                <Link href={`/reviewer/runs/${r.id}`} className="font-medium text-link underline underline-offset-4">{inProgress ? "Watch live" : "Open"}</Link>
                {r.status === "completed" && <Link href={`/reviewer/runs/${r.id}?replay=1`} className="font-medium text-link underline underline-offset-4">Replay</Link>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
