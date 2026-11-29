import Link from "next/link";
import { ArrowRight, CircleAlert, CircleCheck, MessageCircleQuestion, UserRound } from "lucide-react";
import { getCurrentProfile } from "@/lib/auth/session";
import { loadDashboard } from "@/lib/dashboard/load";
import { loadQueue } from "@/lib/review/queue";
import { createClient } from "@/lib/supabase/server";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { SlaCountdown } from "@/components/review/sla-countdown";
import { OutcomeTiles, Panel, PendingAgeingPanel, Stat } from "@/components/dashboard/widgets";
import { ImageSlot } from "@/components/hv/image-slot";
import { btn, PageTitle, SectionHeading, TextLink } from "@/components/hv/ui";
import { cn } from "@/lib/utils";

const REC: Record<string, { label: string; tone: string; icon: typeof CircleCheck }> = {
  approve: { label: "Approve", tone: "text-link", icon: CircleCheck },
  reject: { label: "Reject — needs your confirmation", tone: "text-[#C62828]", icon: CircleAlert },
  review: { label: "Your decision", tone: "text-ink", icon: UserRound },
  request_info: { label: "Ask the vendor", tone: "text-[#9A5B00]", icon: MessageCircleQuestion },
};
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
  const filtered = !(f.view === "all" && !f.tier && !f.sla && !f.age);

  const link = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ ...f, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/reviewer?${q}`;
  };
  const chip = (label: string, patch: Record<string, string | undefined>, active: boolean) => (
    <Link key={label} href={link(patch)} aria-current={active ? "true" : undefined} className={cn("rounded-full border px-4 py-2 text-sm md:text-base", active ? "border-ink bg-ink text-white" : "border-[#C9C9C9] bg-white text-ink hover:bg-fill")}>
      {label}
    </Link>
  );

  return (
    <div className="grid gap-10 md:gap-12">
      <div className="flex flex-wrap items-end gap-4">
        <PageTitle green="queue" sub="Highest priority first. Priority changes the order only — every case gets exactly the same checks.">
          Review
        </PageTitle>
        <div className="ml-auto flex items-center gap-5">
          <RealtimeRefresh channel="review-queue" subs={[{ table: "runs" }, { table: "notifications" }]} debounceMs={800} />
          <TextLink href="/reviewer/runs" className="text-base">Run history</TextLink>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Assigned to me" value={mine.length} />
        <Stat label="Mine at risk (≥ 80 % of time used)" value={mine.filter((r) => r.sla === "urgent" || r.sla === "breached").length} />
        <Stat label="Past deadline (team)" value={all.filter((r) => r.sla === "breached").length} />
        <Stat label="Open cases (team)" value={all.length} />
      </div>

      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Whose cases">
          {chip("All", { view: "all" }, f.view === "all")}
          {chip("Mine", { view: "mine" }, f.view === "mine")}
          {chip("Unassigned", { view: "unassigned" }, f.view === "unassigned")}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="More filters">
          {chip("Any tier", { tier: undefined }, !f.tier)}
          {chip("Tier 1", { tier: "tier1" }, f.tier === "tier1")}
          {chip("High", { tier: "high" }, f.tier === "high")}
          {chip("Standard", { tier: "standard" }, f.tier === "standard")}
          <span aria-hidden className="mx-2 h-6 border-l border-[#C9C9C9]" />
          {chip("Any deadline", { sla: undefined }, !f.sla)}
          {chip("At risk", { sla: "at_risk" }, f.sla === "at_risk")}
          {chip("Past deadline", { sla: "breached" }, f.sla === "breached")}
          <span aria-hidden className="mx-2 h-6 border-l border-[#C9C9C9]" />
          {chip("Any age", { age: undefined }, !f.age)}
          {chip("Waiting > 24 h", { age: "24h" }, f.age === "24h")}
          {chip("Waiting > 48 h", { age: "48h" }, f.age === "48h")}
        </div>
      </div>

      <section aria-labelledby="cases-h" className="grid gap-6">
        <SectionHeading id="cases-h">Cases ({rows.length})</SectionHeading>
        {rows.length === 0 ? (
          filtered ? (
            <p className="text-base text-soft md:text-lg">Nothing matches these filters. <TextLink href="/reviewer">Show all cases</TextLink></p>
          ) : (
            <div className="grid items-center gap-8 md:grid-cols-[320px_1fr]">
              <ImageSlot file="all-caught-up.webp" description="The robot relaxing with a cup of tea next to an empty in-tray — “all caught up”." className="aspect-square w-full max-w-[320px]" />
              <div>
                <p className="text-2xl font-semibold text-ink md:text-3xl">All caught up</p>
                <p className="mt-2 text-base text-soft md:text-lg">No application needs a person right now. New cases appear here by themselves.</p>
              </div>
            </div>
          )
        ) : (
          <ol className="grid gap-4">
            {rows.map((r) => {
              const rec = REC[r.recommendation ?? ""];
              const RecIcon = rec?.icon;
              return (
                <li key={r.runId} className={cn("grid items-center gap-x-8 gap-y-4 rounded-3xl bg-lilac px-6 py-6 md:px-10 lg:grid-cols-[120px_minmax(0,1.6fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.1fr)_auto]", r.sla === "breached" && "border-l-8 border-[#C62828]")}>
                  <details className="group">
                    <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span className="block text-4xl font-semibold text-ink tabular-nums">{r.effectivePriority}</span>
                      <span className="text-sm text-link underline underline-offset-4">Priority · why?</span>
                    </summary>
                    <ul className="mt-3 grid gap-1 text-sm text-ink lg:absolute lg:z-10 lg:mt-2 lg:w-[360px] lg:rounded-2xl lg:border lg:border-line lg:bg-white lg:p-4 lg:shadow-[0_8px_30px_rgba(0,0,0,0.12)]">
                      {r.priorityReasons.filter((x) => x.signal !== "Waiting time").map((x) => (
                        <li key={x.signal}><span className="font-medium tabular-nums">+{x.points}</span> {x.signal}: <span className="text-soft">{x.detail}</span></li>
                      ))}
                      <li><span className="font-medium tabular-nums">+{r.agingPoints}</span> Waiting time <span className="text-soft">(live)</span></li>
                    </ul>
                  </details>
                  <div className="min-w-0">
                    <p className="truncate text-lg font-medium text-ink md:text-xl">{r.legalName}</p>
                    <p className="text-sm text-soft md:text-base">{TIER[r.tier]}</p>
                  </div>
                  <p className={cn("flex items-start gap-2 text-base md:text-lg", rec?.tone)}>
                    {RecIcon && <RecIcon aria-hidden className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />}
                    <span><span className="sr-only">AI recommends: </span>{rec?.label ?? "—"}</span>
                  </p>
                  <p className="text-base text-ink md:text-lg">
                    <span className="sr-only">Owner: </span>
                    {r.assignedTo ? (r.assignedTo === profile.id ? "Me" : names[r.assignedTo] ?? "—") : <span className="text-[#9A5B00]">Unassigned</span>}
                  </p>
                  <div className="text-base md:text-lg"><SlaCountdown enteredAt={r.enteredAt} dueAt={r.dueAt} /></div>
                  <Link href={`/reviewer/cases/${r.runId}`} className={btn("dark", "md", "justify-self-start")}>
                    Open case <ArrowRight aria-hidden className="size-5" strokeWidth={1.5} />
                    <span className="sr-only"> for {r.legalName}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Waiting on vendors">
          <PendingAgeingPanel items={d.pending.items} buckets={d.pending.buckets} />
        </Panel>
        <Panel title={`Team outcomes · last ${d.days} days`}>
          <OutcomeTiles counts={d.byOutcome} />
        </Panel>
      </div>
    </div>
  );
}
