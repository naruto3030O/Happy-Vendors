/**
 * Plain dashboard widgets (Phase 4). Styling is deliberately minimal — the Phase 8 design pass
 * restyles these. Data-viz rules kept: status colours always paired with a label, thin columns
 * with a 2px surface gap between stacked segments, hairline grid, legend + table view.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import {
  AGE_BUCKETS,
  formatDuration,
  OUTCOME_LABEL,
  TIER_LABEL,
  type CheckStat,
  type DayBucket,
  type OpenCase,
  type Outcome,
  type PendingItem,
  type TimeToDecision,
} from "@/lib/dashboard/metrics";

/** Fixed status palette (good / warning / serious / critical) + neutrals for non-decisions. */
export const OUTCOME_COLOR: Record<Outcome, string> = {
  approved: "#0ca30c",
  pending: "#fab219",
  needs_review: "#ec835a",
  rejected: "#d03b3b",
  in_progress: "#2a78d6",
  failed: "#8a8984",
};
const STACK_ORDER: Outcome[] = ["approved", "pending", "needs_review", "rejected", "in_progress", "failed"];

export function Panel({ title, action, children, className = "", id }: { title: string; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`scroll-mt-28 rounded-[28px] bg-lilac p-5 md:p-8 ${className}`}>
      <div className="mb-5 flex items-center justify-between gap-4">
        <h2 className="flex flex-1 items-center gap-4 text-base font-medium tracking-wide text-ink uppercase md:text-lg">
          <span className="shrink-0">{title}</span>
          <span aria-hidden className="h-0 flex-1 border-t border-dashed border-[#BDBDBD]" />
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, dot }: { label: string; value: ReactNode; hint?: ReactNode; dot?: string }) {
  return (
    <div className="rounded-3xl bg-lilac px-5 py-5">
      <p className="flex items-center gap-2 text-sm text-soft md:text-base">
        {dot && <span aria-hidden className="size-2.5 rounded-full" style={{ background: dot }} />}
        {label}
      </p>
      <p className="mt-2 text-3xl font-semibold text-ink tabular-nums md:text-4xl">{value}</p>
      {hint && <p className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}

/**
 * A compact row of numbers: label above a medium number, dotted dividers between, every number on
 * the same baseline. Used for the queue's counts and for outcome totals.
 */
export function StatRow({ items, cols }: { items: { label: string; value: ReactNode; hint?: ReactNode }[]; cols?: string }) {
  return (
    <dl className={`grid grid-cols-2 border-y border-dotted border-[#9A9A9A] ${cols ?? (items.length > 4 ? "sm:grid-cols-3 xl:grid-cols-6" : "md:grid-cols-4")}`}>
      {items.map((i) => (
        <div key={i.label} className="flex flex-col justify-between gap-1 border-dotted border-[#9A9A9A] px-4 py-4 not-first:border-l">
          <dt className="truncate text-sm text-soft" title={i.label}>{i.label}</dt>
          <dd className="text-2xl leading-none font-semibold text-ink tabular-nums md:text-[28px]">
            {i.value}
            {i.hint && <span className="mt-1 block text-xs font-normal text-soft">{i.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function OutcomeTiles({ counts }: { counts: Record<Outcome, number> }) {
  return <StatRow cols="sm:grid-cols-3" items={STACK_ORDER.map((o) => ({ label: OUTCOME_LABEL[o], value: counts[o] }))} />;
}

function niceMax(v: number) {
  if (v <= 4) return Math.max(1, v);
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Runs per IST day, stacked by outcome. Hover/focus a column for the breakdown. */
export function RunsOverTimeChart({ days }: { days: DayBucket[] }) {
  const max = niceMax(Math.max(0, ...days.map((d) => d.total)));
  const present = STACK_ORDER.filter((o) => days.some((d) => d.counts[o] > 0));
  const legend = present.length ? present : (["approved", "pending", "needs_review", "rejected"] as Outcome[]);
  const fmtDay = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", ...opts });
  const ticks = [max, max / 2, 0];

  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
        {legend.map((o) => (
          <li key={o} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-sm" style={{ background: OUTCOME_COLOR[o] }} />
            {OUTCOME_LABEL[o]}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <div className="flex h-44 flex-col justify-between pb-5 text-right text-[11px] tabular-nums text-muted-foreground" aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">
              {Number.isInteger(t) ? t : t.toFixed(1)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {/* hairline grid */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bottom-5 flex flex-col justify-between">
            {ticks.map((t) => (
              <div key={t} className="border-t border-border/70" />
            ))}
          </div>
          <div className="relative flex h-44 items-stretch justify-between gap-1" role="list" aria-label="Runs per day">
            {days.map((d, i) => {
              const segs = STACK_ORDER.filter((o) => d.counts[o] > 0);
              return (
                <div key={d.day} role="listitem" tabIndex={0} className="group relative flex flex-1 flex-col items-center outline-none" aria-label={`${fmtDay(d.day, { day: "numeric", month: "short" })}: ${d.total} run(s)`}>
                  <div className="flex w-full flex-1 flex-col-reverse items-center gap-[2px] pb-px">
                    {segs.map((o, j) => (
                      <div
                        key={o}
                        className={`w-full max-w-6 ${j === segs.length - 1 ? "rounded-t-[4px]" : ""}`}
                        style={{ height: `${(d.counts[o] / max) * 100}%`, background: OUTCOME_COLOR[o] }}
                      />
                    ))}
                  </div>
                  <span className={`h-5 pt-1 text-[11px] text-muted-foreground ${i % 2 && i !== days.length - 1 ? "invisible sm:visible" : ""}`}>{fmtDay(d.day, { day: "numeric" })}</span>
                  {/* tooltip */}
                  <div className="pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max min-w-36 rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-md group-hover:block group-focus:block">
                    <p className="font-medium">{fmtDay(d.day, { weekday: "short", day: "numeric", month: "short" })}</p>
                    <p className="text-muted-foreground">{d.total} run{d.total === 1 ? "" : "s"}</p>
                    {segs.map((o) => (
                      <p key={o} className="flex items-center gap-1.5">
                        <span aria-hidden className="size-2 rounded-sm" style={{ background: OUTCOME_COLOR[o] }} />
                        {OUTCOME_LABEL[o]}: <span className="tabular-nums">{d.counts[o]}</span>
                      </p>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div aria-hidden className="absolute inset-x-0 bottom-5 border-t border-border" />
        </div>
      </div>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">Show as table</summary>
        <table className="mt-2 w-full text-left tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="pr-3 font-medium">Day (IST)</th>
              {STACK_ORDER.map((o) => (
                <th key={o} className="pr-3 text-right font-medium">
                  {OUTCOME_LABEL[o]}
                </th>
              ))}
              <th className="text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day} className="border-t">
                <td className="pr-3">{d.day}</td>
                {STACK_ORDER.map((o) => (
                  <td key={o} className="pr-3 text-right">
                    {d.counts[o]}
                  </td>
                ))}
                <td className="text-right">{d.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** One whole split in two: decided automatically vs routed to a human. */
export function LaneSplit({ auto, human, total }: { auto: number; human: number; total: number }) {
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-muted" aria-hidden>
        {auto > 0 && <div className="h-full rounded-l-full bg-[#2a78d6]" style={{ width: `${pct(auto)}%` }} />}
        {human > 0 && <div className={`h-full bg-[#eb6834] ${auto ? "" : "rounded-l-full"} rounded-r-full`} style={{ width: `${pct(human)}%` }} />}
      </div>
      <ul className="mt-2 grid gap-1 text-sm">
        <li className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 rounded-sm bg-[#2a78d6]" /> Decided automatically <span className="ml-auto tabular-nums">{auto} · {pct(auto)}%</span>
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 rounded-sm bg-[#eb6834]" /> Routed to a human <span className="ml-auto tabular-nums">{human} · {pct(human)}%</span>
        </li>
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        Of {total} completed run{total === 1 ? "" : "s"}. In <code>assist</code> mode every clean run is routed to a human to confirm.
      </p>
    </div>
  );
}

export function TimeToDecisionPanel({ t }: { t: TimeToDecision }) {
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Overall" value={formatDuration(t.overall.avgMs)} hint={`${t.overall.n} decided`} />
        <Stat label="Automatic" value={formatDuration(t.auto.avgMs)} hint={`${t.auto.n} runs`} />
        <Stat label="With human review" value={formatDuration(t.human.avgMs)} hint={`${t.human.n} decided · ${t.awaitingHuman} waiting`} />
      </div>
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="pb-1 font-medium">Priority tier</th>
            <th className="pb-1 text-right font-medium">Avg time to decision</th>
            <th className="pb-1 text-right font-medium">Decided</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(TIER_LABEL) as (keyof typeof TIER_LABEL)[]).map((k) => (
            <tr key={k} className="border-t">
              <td className="py-1">{TIER_LABEL[k]}</td>
              <td className="py-1 text-right tabular-nums">{formatDuration(t.byTier[k].avgMs)}</td>
              <td className="py-1 text-right tabular-nums">{t.byTier[k].n}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">Human-lane times fill in once reviewers record decisions (Phase 7). Runs still waiting are excluded from the average.</p>
    </div>
  );
}

const SEV_BADGE: Record<string, string> = {
  blocker: "bg-red-600 text-white",
  fixable: "bg-[#E08A00] text-black",
  review: "bg-brand text-white",
  info: "bg-muted text-muted-foreground",
};

export function TopChecks({ checks }: { checks: CheckStat[] }) {
  if (!checks.length) return <p className="text-sm text-muted-foreground">No failing checks in this period.</p>;
  const max = Math.max(...checks.map((c) => c.runs));
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th className="pb-1 font-medium">Check</th>
          <th className="pb-1 font-medium">Severity</th>
          <th className="w-2/5 pb-1 font-medium">Runs affected</th>
        </tr>
      </thead>
      <tbody>
        {checks.map((c) => (
          <tr key={c.check_code} className="border-t">
            <td className="py-1.5 pr-2">
              <code className="text-xs">{c.check_code}</code>
            </td>
            <td className="py-1.5 pr-2">
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${SEV_BADGE[c.severity]}`}>{c.severity}</span>
            </td>
            <td className="py-1.5">
              <div className="flex items-center gap-2">
                <div className="h-2 flex-1 rounded-r-[4px] bg-muted">
                  <div className="h-2 rounded-r-[4px] bg-[#2a78d6]" style={{ width: `${(c.runs / max) * 100}%` }} />
                </div>
                <span className="w-16 text-right tabular-nums">
                  {c.runs} · {Math.round(c.share * 100)}%
                </span>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PendingAgeingPanel({ items, buckets, expiryDays = 14 }: { items: PendingItem[]; buckets: Record<string, number>; expiryDays?: number }) {
  const max = Math.max(1, ...Object.values(buckets));
  if (!items.length && Object.values(buckets).every((n) => !n)) {
    return (
      <div className="grid gap-1 py-2">
        <p className="text-base text-ink md:text-lg">No vendor is waiting to fix anything.</p>
        <p className="text-sm text-soft">When a check asks a vendor for a fix, they appear here with how long they’ve been waiting. Applications expire after {expiryDays} days without a response.</p>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <ul className="grid gap-1 text-sm">
        {AGE_BUCKETS.map((b) => (
          <li key={b} className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-xs text-muted-foreground">{b}</span>
            <div className="h-2 flex-1 rounded-r-[4px] bg-muted">
              <div className={`h-2 rounded-r-[4px] ${b === "14+ days" ? "bg-[#d03b3b]" : "bg-[#fab219]"}`} style={{ width: `${(buckets[b] / max) * 100}%` }} />
            </div>
            <span className="w-6 text-right tabular-nums">{buckets[b]}</span>
          </li>
        ))}
      </ul>
      {items.length > 0 ? (
        <ul className="grid gap-1 border-t pt-2 text-sm">
          {items.slice(0, 5).map((i) => (
            <li key={i.vendorId} className="flex justify-between gap-2">
              <Link href={`/reviewer/runs/${i.runId}`} className="truncate underline-offset-2 hover:underline">
                {i.legalName}
              </Link>
              <span className="shrink-0 tabular-nums text-muted-foreground">{formatDuration(i.ageMs)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No vendors waiting on fixes.</p>
      )}
      <p className="text-xs text-muted-foreground">Pending applications expire after {expiryDays} days without a response.</p>
    </div>
  );
}

const SLA_META = {
  breached: { icon: "✕", label: "Breached", cls: "text-red-700 dark:text-red-400" },
  due_soon: { icon: "!", label: "Due soon", cls: "text-[#9A5B00]" },
  on_track: { icon: "✓", label: "On track", cls: "text-link" },
  no_deadline: { icon: "–", label: "No deadline", cls: "text-muted-foreground" },
} as const;

export function OpenCasesTable({ cases, names, now, empty = "Nothing waiting for review." }: { cases: OpenCase[]; names: Record<string, string>; now: string; empty?: string }) {
  if (!cases.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="pb-1 font-medium">Vendor</th>
            <th className="pb-1 font-medium">Tier</th>
            <th className="pb-1 font-medium">Assigned to</th>
            <th className="pb-1 font-medium">SLA</th>
            <th className="pb-1 text-right font-medium">Time left</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => {
            const m = SLA_META[c.sla];
            return (
              <tr key={c.runId} className="border-t">
                <td className="py-1.5 pr-2">
                  <Link href={`/reviewer/cases/${c.runId}`} className="underline-offset-2 hover:underline">
                    {c.legalName}
                  </Link>
                </td>
                <td className="py-1.5 pr-2 text-xs">{TIER_LABEL[c.tier]}</td>
                <td className="py-1.5 pr-2">{c.assignedTo ? (names[c.assignedTo] ?? "—") : "Unassigned"}</td>
                <td className={`py-1.5 pr-2 ${m.cls}`}>
                  <span aria-hidden>{m.icon}</span> {m.label}
                </td>
                <td className="py-1.5 text-right tabular-nums">
                  {c.msLeft === null ? "—" : c.msLeft < 0 ? `${formatDuration(-c.msLeft)} over` : formatDuration(c.msLeft)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">As of {new Date(now).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" })} IST.</p>
    </div>
  );
}
