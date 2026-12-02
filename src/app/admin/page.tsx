import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { loadDashboard } from "@/lib/dashboard/load";
import { formatDuration } from "@/lib/dashboard/metrics";
import { loadPendingSpend } from "@/lib/invites/pending-spend";
import { requesterStats } from "@/lib/invites/service";
import { daysAgoIso } from "@/lib/time";
import { SlaSweepButton } from "./sla-sweep-button";
import { DevOnly } from "@/components/hv/dev-mode";
import { AUTONOMY_LABEL } from "@/lib/labels";
import { loadFinalDecisions } from "@/lib/dashboard/decisions";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { RunHistoryTable } from "@/components/run-history-table";
import { PageTitle } from "@/components/hv/ui";
import { DataTable, Insight } from "@/components/hv/text";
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
  const [d, pendingSpend] = await Promise.all([loadDashboard({ days: 30, chartDays: 14 }), loadPendingSpend()]);
  const supabase = await createClient();
  const [{ data: rules }, { data: checklist }, { data: autonomy }, { data: invites }] = await Promise.all([
    supabase.from("rules_config").select("version").eq("is_active", true).maybeSingle(),
    supabase.from("checklist_config").select("version").eq("is_active", true).maybeSingle(),
    supabase.from("settings").select("value").eq("key", "autonomy_level").maybeSingle(),
    supabase.from("vendor_invites").select("requested_by, created_at, needed_by, urgent_justification").gte("created_at", daysAgoIso(90)),
  ]);
  const decisions = await loadFinalDecisions(supabase, d.runs.slice(0, 10).map((r) => r.vendor.id));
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

      {pendingSpend.count > 0 && (
        <section aria-labelledby="pending-spend-heading" className="grid gap-2 rounded-2xl border border-red-200 bg-red-50 p-5">
          <h2 id="pending-spend-heading" className="text-lg font-semibold text-red-800">
            {pendingSpend.count} {pendingSpend.count === 1 ? "invite needs" : "invites need"} Admin spend confirmation
          </h2>
          <ul className="grid gap-1 text-sm">
            {pendingSpend.items.map((item, index) => (
              <li key={index}>{item.company_name} &middot; {new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 2 }).format(Number(item.expected_annual_spend_inr))} per year</li>
            ))}
          </ul>
          <Link href="/admin/invites#pending-spend" className="justify-self-start font-medium text-red-800 underline underline-offset-4">Review pending spend</Link>
        </section>
      )}

      {/* Reading order: outcome totals → where work is waiting → recent runs → timing and diagnostics. */}
      <Panel title="Runs by outcome" lead={`What each run ended in, over the last ${d.days} days (the same words as run history).`}>
        <OutcomeTiles counts={d.byOutcome} />
      </Panel>

      <section aria-labelledby="waiting-h" className="grid gap-5 border-t border-dotted border-[#9A9A9A] pt-8">
        <div className="grid gap-2">
          <h2 id="waiting-h" className="text-2xl leading-tight font-semibold text-ink md:text-[1.875rem] md:leading-[2.5rem]">Where work is waiting</h2>
          <p className="text-base text-ink/80 md:text-lg">Open applications right now: with a reviewer, or back with the vendor to fix.</p>
        </div>
        <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
          <div className="grid content-start gap-4">
            <h3 className="text-xl font-semibold text-ink">Waiting for a reviewer <span className="text-base font-normal text-soft">{d.openCases.length}</span></h3>
            {d.openCases.length ? <OpenCasesTable cases={d.openCases.slice(0, 6)} names={names} now={d.now} /> : <p className="text-base text-ink/80">Nothing is waiting for a reviewer.</p>}
          </div>
          <div className="grid content-start gap-4">
            <h3 className="text-xl font-semibold text-ink">Waiting on vendors <span className="text-base font-normal text-soft">{d.pending.items.length}</span></h3>
            {d.pending.items.length || Object.values(d.pending.buckets).some(Boolean) ? (
              <PendingAgeingPanel items={d.pending.items} buckets={d.pending.buckets} />
            ) : (
              <p className="text-base text-ink/80">No vendor is waiting to fix anything.</p>
            )}
          </div>
        </div>
      </section>

      <Panel title="Recent runs" lead="The last 10 runs: what each ended in, and where the application is now." action={<Link href="/reviewer/runs" className="text-base font-medium text-link underline underline-offset-4">All runs →</Link>}>
        <RunHistoryTable runs={d.runs.slice(0, 10)} decisions={decisions} empty="No runs yet." />
      </Panel>

      {(() => {
        // Timing and diagnostics. Cards with data share a two-column grid; an empty card becomes one
        // compact line below, so no row is left half empty.
        const cards = [
          { key: "chart", title: "Applications checked", lead: "Runs per day by outcome, last 14 days.", empty: d.overTime.every((x) => !x.total), emptyText: "No applications were checked in the last 14 days.", node: <RunsOverTimeChart days={d.overTime} /> },
          { key: "lanes", title: "Sent back automatically or to a reviewer", lead: `Finished runs in the last ${d.days} days, by where the checks sent them.`, empty: !d.lanes.total, emptyText: "No application has finished its checks yet.", node: <LaneSplit {...d.lanes} /> },
          { key: "ttd", title: "Time to decision by priority", lead: `From submission to decision, decided runs in the last ${d.days} days.`, empty: !d.timeToDecision.overall.n && !d.timeToDecision.awaitingHuman, emptyText: "Nothing has been decided yet.", node: <TimeToDecisionPanel t={d.timeToDecision} /> },
          { key: "checks", title: "Checks that fail most", lead: `Share of finished runs each check stopped, last ${d.days} days.`, empty: !d.topChecks.length, emptyText: "No check has failed in this period.", node: <TopChecks checks={d.topChecks} /> },
        ];
        const full = cards.filter((c) => !c.empty);
        const empty = cards.filter((c) => c.empty);
        return (
          <>
            {full.length > 0 && (
              <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
                {full.map((c, i) => (
                  <Panel key={c.key} title={c.title} lead={c.lead} className={full.length % 2 === 1 && i === full.length - 1 ? "lg:col-span-2" : ""}>
                    {c.node}
                  </Panel>
                ))}
              </div>
            )}
            {empty.length > 0 && (
              <ul className="grid border-t border-dotted border-[#9A9A9A]">
                {empty.map((c) => (
                  <li key={c.key} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[#E6E6E6] py-4 last:border-0">
                    <span className="text-xl font-semibold text-ink">{c.title}</span>
                    <span className="text-base text-ink/80">{c.emptyText}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        );
      })()}

      <Panel title="Reviewers and deadlines" lead="Open cases per reviewer now, and decisions made on time in the last 30 days." action={<SlaSweepButton />}>
        <div className="grid gap-6">
          <StatRow
            items={[
              { label: "Open cases with a person", value: d.openCases.length },
              { label: "Past deadline (open)", value: breached, hint: breached ? "Open the case to reassign" : "All within the deadline" },
              { label: "Decided on time", value: d.sla.pct === null ? "—" : `${d.sla.pct} %`, hint: `${d.sla.onTime} of ${d.sla.decided} decisions` },
              { label: "Average time with a person", value: formatDuration(d.sla.avgInReviewMs) },
            ]}
          />
          <DataTable
            rows={d.workload}
            rowKey={(w) => w.assignedTo ?? "none"}
            empty="No open cases."
            columns={[
              { key: "who", label: "Reviewer", width: "minmax(0,2fr)", primary: true, render: (w) => w.name },
              { key: "open", label: "Open cases", width: "minmax(0,1fr)", align: "right", render: (w) => <span className="tabular-nums">{w.open}</span> },
              { key: "late", label: "Past deadline", width: "minmax(0,1fr)", align: "right", render: (w) => <span className={`tabular-nums ${w.breached ? "font-medium text-[#C62828]" : ""}`}>{w.breached}</span> },
            ]}
          />
          {d.sla.lateByReviewer.length > 0 && (
            <Insight>Late decisions so far: {d.sla.lateByReviewer.map((l) => `${names[l.assignedTo ?? ""] ?? "Unassigned"} ${l.late}`).join(", ")}.</Insight>
          )}
        </div>
      </Panel>

      <Panel title="Requests per requester" lead="Vendor invites each requester sent in the last 90 days." action={<Link href="/admin/invites" className="text-base font-medium text-link underline underline-offset-4">All vendor invites →</Link>}>
        <div className="grid gap-5">
          <DataTable
            rows={perRequester}
            rowKey={(r) => r.requestedBy}
            empty="No vendor invites yet."
            columns={[
              { key: "who", label: "Requester", width: "minmax(0,2fr)", primary: true, render: (r) => staffName(r.requestedBy) },
              { key: "sent", label: "Invites sent", width: "minmax(0,1fr)", align: "right", render: (r) => <span className="tabular-nums">{r.sent}</span> },
              { key: "urgent", label: "Marked urgent", width: "minmax(0,1fr)", align: "right", render: (r) => <span className={`tabular-nums ${r.urgentPct >= 50 ? "font-medium text-[#9A5B00]" : ""}`}>{r.urgentPct} %</span> },
              { key: "lead", label: "Average lead time", width: "minmax(0,1fr)", align: "right", render: (r) => <span className="tabular-nums">{r.avgLeadDays} days</span> },
            ]}
          />
          {perRequester.length > 0 && <Insight>A requester who marks most invites urgent, or always leaves little lead time, is worth a conversation: urgency moves vendors up the queue.</Insight>}
        </div>
      </Panel>

    </div>
  );
}
