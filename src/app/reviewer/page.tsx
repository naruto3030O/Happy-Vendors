import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CircleAlert, CircleCheck, MessageCircleQuestion, UserRound } from "lucide-react";
import { getCurrentProfile } from "@/lib/auth/session";
import { loadDashboard } from "@/lib/dashboard/load";
import { loadQueue } from "@/lib/review/queue";
import { createClient } from "@/lib/supabase/server";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { SlaCountdown } from "@/components/review/sla-countdown";
import { OutcomeTiles, PendingAgeingPanel, StatRow } from "@/components/dashboard/widgets";
import { btn, H2, Lead, PageTitle, Section, TextLink } from "@/components/hv/ui";
import { cn } from "@/lib/utils";
import { applicationNo } from "@/lib/vendor/status";
import { plainText } from "@/lib/labels";
import { QueueDropdowns } from "./queue-filters";

const REC: Record<string, { label: string; tone: string; icon: typeof CircleCheck }> = {
  approve: { label: "Approve", tone: "text-link", icon: CircleCheck },
  reject: { label: "Reject", tone: "text-[#C62828]", icon: CircleAlert },
  review: { label: "Your decision", tone: "text-ink", icon: UserRound },
  request_info: { label: "Ask the vendor", tone: "text-[#9A5B00]", icon: MessageCircleQuestion },
};
const TIER: Record<string, string> = { tier1: "Tier 1 · strategic", high: "High priority", standard: "Standard" };
const COLS = "lg:grid-cols-[7.5rem_minmax(0,2.2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.1fr)_auto]";

/**
 * Priority queue (Section 14 reviewer workspace): every open human case, highest trust-weighted
 * priority first, with a live SLA countdown. Filters: whose (tabs), tier, deadline, waiting time.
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
  const filtered = !(f.view === "all" && !f.tier && !f.sla && !f.age);
  const all = filtered ? await loadQueue(supabase, profile.id, {}) : rows;
  const names = Object.fromEntries((staff ?? []).map((s) => [s.id, `${s.full_name ?? "—"}${s.is_out_of_office ? " (away)" : ""}`]));
  const mine = all.filter((r) => r.assignedTo === profile.id);

  const tab = (label: string, view: string) => {
    const q = new URLSearchParams(Object.entries({ ...f, view }).filter(([, v]) => v && v !== "all") as [string, string][]);
    const active = f.view === view;
    return (
      <Link key={view} href={`/reviewer${q.size ? `?${q}` : ""}`} aria-current={active ? "page" : undefined} className={cn("relative py-2 text-base md:text-lg", active ? "font-medium text-ink" : "text-soft hover:text-ink")}>
        {label}
        {active && <span aria-hidden className="absolute inset-x-0 -bottom-px h-[0.1875rem] rounded-full bg-brand" />}
      </Link>
    );
  };

  return (
    <div className="grid gap-10 md:gap-12">
      <div className="flex flex-wrap items-end gap-4">
        <PageTitle green="queue" sub="Highest priority first. Priority changes the order only — every case gets exactly the same checks.">
          Review
        </PageTitle>
        <div className="ml-auto">
          <RealtimeRefresh channel="review-queue" subs={[{ table: "runs" }, { table: "notifications" }]} debounceMs={800} />
        </div>
      </div>

      <StatRow
        items={[
          { label: "Assigned to me", value: mine.length },
          { label: "Mine at risk (≥ 80 % of time used)", value: mine.filter((r) => r.sla === "urgent" || r.sla === "breached").length },
          { label: "Past deadline (team)", value: all.filter((r) => r.sla === "breached").length },
          { label: "Open cases (team)", value: all.length },
        ]}
      />

      <section aria-labelledby="cases-h" className="grid gap-6 border-t border-dotted border-[#9A9A9A] pt-8">
        <div className="grid gap-3">
          <div className="grid gap-2">
            <H2 id="cases-h">
              Cases<span className="ml-3 align-middle text-base font-normal text-soft md:text-lg">{rows.length} shown</span>
            </H2>
            <p className="text-base text-ink/80 md:text-lg">Cases waiting for a person, highest priority first.</p>
          </div>
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-dotted border-[#9A9A9A]">
          <nav aria-label="Whose cases" className="flex gap-8">
            {tab("All", "all")}
            {tab("Mine", "mine")}
            {tab("Unassigned", "unassigned")}
          </nav>
          <div className="pb-3">
            <QueueDropdowns />
          </div>
        </div>
        </div>

        {rows.length === 0 ? (
          filtered ? (
            <Lead className="py-6">
              Nothing matches these filters. <TextLink href="/reviewer">Show all cases</TextLink>
            </Lead>
          ) : (
            <div className="grid items-center gap-8 py-6 md:grid-cols-[minmax(0,22.5rem)_1fr] md:gap-14">
              <Image src="/brand/all-caught-up.webp" alt="" width={1000} height={853} className="mx-auto h-auto w-full max-w-[18.75rem]" />
              <div>
                <p className="text-2xl font-semibold text-ink md:text-3xl">All caught up</p>
                <p className="mt-2 text-base text-soft md:text-lg">No application needs a person right now. New cases appear here by themselves.</p>
              </div>
            </div>
          )
        ) : (
          <div role="table" aria-label="Open cases" className="grid gap-3">
            <div role="row" className={cn("hidden gap-x-4 px-6 pb-2 xl:gap-x-8 text-sm font-medium text-soft lg:grid", COLS)}>
              <span role="columnheader">Priority</span>
              <span role="columnheader">Vendor</span>
              <span role="columnheader">AI suggestion</span>
              <span role="columnheader">Owner</span>
              <span role="columnheader">Deadline</span>
              <span role="columnheader">Actions</span>
            </div>
            {rows.map((r) => {
              const rec = REC[r.recommendation ?? ""];
              const RecIcon = rec?.icon;
              return (
                <div role="row" key={r.runId} className={cn("relative grid items-center gap-x-4 gap-y-3 xl:gap-x-8 rounded-3xl bg-lilac py-4 pr-6 pl-6", COLS, r.sla === "breached" && "ring-2 ring-[#C62828]")}>
                  <div role="cell">
                    <details>
                      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                        <span className="text-[1.875rem] leading-none font-semibold text-ink tabular-nums">{r.effectivePriority}</span>
                        <span className="ml-2 text-sm text-link underline underline-offset-4">why?</span>
                      </summary>
                      <ul className="mt-3 grid gap-1 text-sm text-ink lg:absolute lg:z-10 lg:mt-2 lg:w-[23.75rem] lg:rounded-2xl lg:border lg:border-line lg:bg-white lg:p-4 lg:shadow-[0_0.5rem_1.875rem_rgba(0,0,0,0.12)]">
                        {r.priorityReasons.filter((x) => x.signal !== "Waiting time").map((x) => (
                          <li key={x.signal}><span className="font-medium tabular-nums">+{x.points}</span> {x.signal}: <span className="text-soft">{plainText(x.detail)}</span></li>
                        ))}
                        <li><span className="font-medium tabular-nums">+{r.agingPoints}</span> Waiting time <span className="text-soft">(live)</span></li>
                      </ul>
                    </details>
                  </div>
                  <div role="cell" className="grid min-w-0 gap-1">
                    <p className="text-base font-semibold break-words text-ink">{r.legalName}</p>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-soft">
                      <span className="whitespace-nowrap tabular-nums"><span className="sr-only">Application </span>{applicationNo(r.vendorId)}</span>
                      <span>{TIER[r.tier]}</span>
                    </div>
                  </div>
                  <p role="cell" className={cn("flex min-w-0 items-start gap-2 text-base", rec?.tone)}>
                    {RecIcon && <RecIcon aria-hidden className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />}
                    <span>AI suggests: {rec?.label ?? "—"}</span>
                  </p>
                  <p role="cell" className="min-w-0 text-base break-words text-ink">
                    <span className="text-sm text-soft lg:hidden">Owner: </span>
                    {r.assignedTo ? <>{names[r.assignedTo] ?? "—"}{r.assignedTo === profile.id && <span className="text-soft"> (you)</span>}</> : <span className="text-[#9A5B00]">Unassigned</span>}
                  </p>
                  <div role="cell" className="text-base"><SlaCountdown enteredAt={r.enteredAt} dueAt={r.dueAt} /></div>
                  <div role="cell">
                    <Link href={`/reviewer/cases/${r.runId}`} className={btn("dark", "sm")}>
                      Open case <ArrowRight aria-hidden className="size-4" strokeWidth={1.75} />
                      <span className="sr-only"> for {r.legalName}, application {applicationNo(r.vendorId)}</span>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <Section title={`Team outcomes · last ${d.days} days`} id="outcomes" lead="What each run ended in, across the whole team.">
        <OutcomeTiles counts={d.byOutcome} />
      </Section>
      <Section title="Waiting on vendors" id="waiting" lead="Applications sent back for fixes, and how long they have waited.">
        <PendingAgeingPanel items={d.pending.items} buckets={d.pending.buckets} />
      </Section>
    </div>
  );
}
