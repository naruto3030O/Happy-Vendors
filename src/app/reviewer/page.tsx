import Link from "next/link";
import { getCurrentProfile } from "@/lib/auth/session";
import { loadDashboard } from "@/lib/dashboard/load";
import { loadQueue } from "@/lib/review/queue";
import { createClient } from "@/lib/supabase/server";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { SlaCountdown } from "@/components/review/sla-countdown";
import { OutcomeTiles, Panel, PendingAgeingPanel, Stat } from "@/components/dashboard/widgets";

const REC: Record<string, string> = { approve: "Approve", reject: "Reject (confirm)", review: "Human decision", request_info: "Ask vendor" };
const TIER: Record<string, string> = { tier1: "Tier 1 · strategic", high: "High", standard: "Standard" };

/**
 * Priority queue (Section 14 reviewer workspace): every open human case, highest trust-weighted
 * priority first, with a live SLA countdown. Filters: whose, tier, SLA state, age.
 */
export default async function ReviewQueue({ searchParams }: PageProps<"/reviewer">) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const f = { view: str("view") ?? "all", tier: str("tier"), sla: str("sla"), age: str("age") };
  const profile = (await getCurrentProfile())!;
  const supabase = await createClient();
  const [rows, d, { data: staff }] = await Promise.all([
    loadQueue(supabase, profile.id, f),
    loadDashboard({ days: 30 }),
    supabase.from("profiles").select("id, full_name, is_out_of_office").in("role", ["reviewer", "admin"]),
  ]);
  const all = f.view === "all" && !f.tier && !f.sla && !f.age ? rows : await loadQueue(supabase, profile.id, {});
  const names = Object.fromEntries((staff ?? []).map((s) => [s.id, `${s.full_name ?? "—"}${s.is_out_of_office ? " (away)" : ""}`]));
  const mine = all.filter((r) => r.assignedTo === profile.id);

  const link = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ ...f, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/reviewer?${q}`;
  };
  const chip = (label: string, patch: Record<string, string | undefined>, active: boolean) => (
    <Link key={label} href={link(patch)} aria-current={active ? "true" : undefined} className={`rounded-full border px-3 py-1 text-sm ${active ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
      {label}
    </Link>
  );

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Review queue</h1>
          <p className="text-sm text-muted-foreground">Highest priority first. Priority changes the order only — every case gets the same checks.</p>
        </div>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <RealtimeRefresh channel="review-queue" subs={[{ table: "runs" }, { table: "notifications" }]} debounceMs={800} />
          <Link href="/reviewer/runs" className="underline">Run history →</Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Assigned to me" value={mine.length} />
        <Stat label="Mine at risk (≥ 80 % of SLA)" value={mine.filter((r) => r.sla === "urgent" || r.sla === "breached").length} />
        <Stat label="Breached (team)" value={all.filter((r) => r.sla === "breached").length} />
        <Stat label="Open cases (team)" value={all.length} />
      </div>

      <div className="grid gap-2">
        <div className="flex flex-wrap gap-2" aria-label="Whose cases">
          {chip("All", { view: "all" }, f.view === "all")}
          {chip("Mine", { view: "mine" }, f.view === "mine")}
          {chip("Unassigned", { view: "unassigned" }, f.view === "unassigned")}
        </div>
        <div className="flex flex-wrap gap-2" aria-label="More filters">
          {chip("Any tier", { tier: undefined }, !f.tier)}
          {chip("Tier 1", { tier: "tier1" }, f.tier === "tier1")}
          {chip("High", { tier: "high" }, f.tier === "high")}
          {chip("Standard", { tier: "standard" }, f.tier === "standard")}
          <span className="mx-1 border-l" aria-hidden />
          {chip("Any SLA", { sla: undefined }, !f.sla)}
          {chip("At risk", { sla: "at_risk" }, f.sla === "at_risk")}
          {chip("Breached", { sla: "breached" }, f.sla === "breached")}
          <span className="mx-1 border-l" aria-hidden />
          {chip("Any age", { age: undefined }, !f.age)}
          {chip("Waiting > 24 h", { age: "24h" }, f.age === "24h")}
          {chip("Waiting > 48 h", { age: "48h" }, f.age === "48h")}
        </div>
      </div>

      <Panel title={`Cases (${rows.length})`}>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing matches these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Priority</th>
                  <th className="py-2 pr-3 font-medium">Vendor</th>
                  <th className="py-2 pr-3 font-medium">AI recommends</th>
                  <th className="py-2 pr-3 font-medium">Tier</th>
                  <th className="py-2 pr-3 font-medium">Owner</th>
                  <th className="py-2 pr-3 font-medium">SLA</th>
                  <th className="py-2 font-medium"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.runId} className={`border-t align-top ${r.sla === "breached" ? "bg-destructive/5" : ""}`}>
                    <td className="py-2 pr-3">
                      <details>
                        <summary className="cursor-pointer font-mono font-medium">{r.effectivePriority}</summary>
                        <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
                          {r.priorityReasons.filter((x) => x.signal !== "Waiting time").map((x) => (
                            <li key={x.signal}>+{x.points} {x.signal}: {x.detail}</li>
                          ))}
                          <li>+{r.agingPoints} Waiting time (live)</li>
                        </ul>
                      </details>
                    </td>
                    <td className="py-2 pr-3 font-medium">{r.legalName}</td>
                    <td className={`py-2 pr-3 ${r.recommendation === "reject" ? "text-destructive" : ""}`}>{REC[r.recommendation ?? ""] ?? "—"}</td>
                    <td className="py-2 pr-3">{TIER[r.tier]}</td>
                    <td className="py-2 pr-3">{r.assignedTo ? (r.assignedTo === profile.id ? "Me" : names[r.assignedTo] ?? "—") : <span className="text-amber-700">Unassigned</span>}</td>
                    <td className="py-2 pr-3"><SlaCountdown enteredAt={r.enteredAt} dueAt={r.dueAt} /></td>
                    <td className="py-2">
                      <Link href={`/reviewer/cases/${r.runId}`} className="underline">Open case</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Waiting on vendors (pending fixes)">
          <PendingAgeingPanel items={d.pending.items} buckets={d.pending.buckets} />
        </Panel>
        <Panel title={`Team outcomes (last ${d.days} days)`}>
          <OutcomeTiles counts={d.byOutcome} />
        </Panel>
      </div>
    </div>
  );
}
