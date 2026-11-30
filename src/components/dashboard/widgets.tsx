/**
 * Dashboard widgets. Styling follows the vendor flow (UI_FIX.md); the design pass
 * restyles these. Data-viz rules kept: status colours always paired with a label, thin columns
 * with a 2px surface gap between stacked segments, hairline grid, legend + table view.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { DevOnly } from "@/components/hv/dev-mode";
import { checkLabel, SEVERITY_LABEL } from "@/lib/labels";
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
  approved: "#48BD00",
  pending: "#E08A00",
  needs_review: "#F5C26B",
  rejected: "#C62828",
  in_progress: "#2B7000",
  failed: "#8A8984",
};
const STACK_ORDER: Outcome[] = ["approved", "pending", "needs_review", "rejected", "in_progress", "failed"];

/**
 * A dashboard section on white (UI_FIX.md Section 1): a dotted divider, the 30px H2 that wraps
 * normally, any buttons BELOW the heading, then the content. No boxes.
 */
export function Panel({ title, action, children, className = "", id }: { title: string; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`grid min-w-0 scroll-mt-28 content-start gap-5 border-t border-dotted border-[#9A9A9A] pt-8 ${className}`}>
      <h2 className="text-2xl leading-tight font-semibold text-ink md:text-[30px] md:leading-[40px]">{title}</h2>
      {action && <div className="flex flex-wrap items-center gap-3">{action}</div>}
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A lilac number tile: 14px muted label on one line, 30px number. */
export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode; dot?: string }) {
  return (
    <div className="grid content-between gap-2 rounded-3xl bg-lilac px-5 py-4">
      <p className="text-sm text-soft">{label}</p>
      <p className="text-[30px] leading-none font-semibold text-ink tabular-nums">{value}</p>
      {hint && <p className="text-sm text-soft">{hint}</p>}
    </div>
  );
}

/**
 * Equal lilac tiles in one row: labels on one line, every number on the same baseline.
 * Used for the queue's counts and for outcome totals.
 */
export function StatRow({ items, cols }: { items: { label: string; value: ReactNode; hint?: ReactNode }[]; cols?: string }) {
  return (
    <dl className={`grid grid-cols-2 gap-4 ${cols ?? (items.length > 4 ? "md:grid-cols-3 2xl:grid-cols-6" : "md:grid-cols-4")}`}>
      {items.map((i) => (
        <div key={i.label} className="grid content-between gap-3 rounded-3xl bg-lilac px-5 py-4">
          <dt className="text-sm text-soft">{i.label}</dt>
          <dd className="text-[30px] leading-none font-semibold text-ink tabular-nums">
            {i.value}
            {i.hint && <span className="mt-1 block text-sm font-normal text-soft">{i.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function OutcomeTiles({ counts }: { counts: Record<Outcome, number> }) {
  return <StatRow items={STACK_ORDER.map((o) => ({ label: OUTCOME_LABEL[o], value: counts[o] }))} />;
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
        {auto > 0 && <div className="h-full rounded-l-full bg-brand" style={{ width: `${pct(auto)}%` }} />}
        {human > 0 && <div className={`h-full bg-[#E08A00] ${auto ? "" : "rounded-l-full"} rounded-r-full`} style={{ width: `${pct(human)}%` }} />}
      </div>
      <ul className="mt-3 grid gap-2 text-base">
        <li className="flex items-center gap-2">
          <span aria-hidden className="size-3 rounded-sm bg-brand" /> Decided by the rules <span className="ml-auto tabular-nums">{auto} · {pct(auto)}%</span>
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="size-3 rounded-sm bg-[#E08A00]" /> Sent to a person <span className="ml-auto tabular-nums">{human} · {pct(human)}%</span>
        </li>
      </ul>
      <p className="mt-3 text-sm text-soft">
        Of {total} completed run{total === 1 ? "" : "s"}. While a person confirms every decision, every clean run is sent to a person too.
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
      <table className="w-full text-left text-base">
        <thead className="text-sm text-soft">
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
      <p className="text-sm text-soft">Times with a person fill in as reviewers decide. Cases still waiting aren’t counted. The fast lane should be the quickest.</p>
    </div>
  );
}

const SEV_BADGE: Record<string, string> = {
  blocker: "bg-[#FDECEC] text-[#C62828]",
  fixable: "bg-[#FFF4E0] text-[#9A5B00]",
  review: "bg-fill text-ink",
  info: "bg-fill text-soft",
};

export function TopChecks({ checks }: { checks: CheckStat[] }) {
  if (!checks.length) return <p className="text-lg text-ink/90 md:text-xl">No check has failed in this period.</p>;
  const max = Math.max(...checks.map((c) => c.runs));
  return (
    <table className="w-full text-left text-base">
      <thead className="text-sm text-soft">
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
              {checkLabel(c.check_code)}
              <DevOnly><span className="block text-sm text-soft">{c.check_code}</span></DevOnly>
            </td>
            <td className="py-1.5 pr-2">
              <span className={`rounded-full px-2.5 py-0.5 text-sm whitespace-nowrap ${SEV_BADGE[c.severity]}`}>{SEVERITY_LABEL[c.severity] ?? c.severity}</span>
            </td>
            <td className="py-1.5">
              <div className="flex items-center gap-2">
                <div className="h-2 flex-1 rounded-r-[4px] bg-muted">
                  <div className="h-2 rounded-r-[4px] bg-brand" style={{ width: `${(c.runs / max) * 100}%` }} />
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
      <p className="text-lg text-ink/90 md:text-xl">No vendor is waiting to fix anything right now.</p>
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
  breached: { icon: "✕", label: "Past deadline", cls: "text-[#C62828]" },
  due_soon: { icon: "!", label: "Due soon", cls: "text-[#9A5B00]" },
  on_track: { icon: "✓", label: "On track", cls: "text-link" },
  no_deadline: { icon: "–", label: "No deadline", cls: "text-muted-foreground" },
} as const;

export function OpenCasesTable({ cases, names, now, empty = "Nothing is waiting for a reviewer." }: { cases: OpenCase[]; names: Record<string, string>; now: string; empty?: string }) {
  if (!cases.length) return <p className="text-lg text-ink/90 md:text-xl">{empty}</p>;
  return (
    <div className="grid gap-2">
      <ul className="grid">
        {cases.map((c) => {
          const m = SLA_META[c.sla];
          return (
            <li key={c.runId} className="grid gap-1 border-t border-[#E6E6E6] py-3 first:border-0">
              <Link href={`/reviewer/cases/${c.runId}`} className="text-base font-medium text-ink hover:underline">{c.legalName}</Link>
              <p className="flex flex-wrap gap-x-3 text-sm text-soft">
                <span>{TIER_LABEL[c.tier]}</span>
                <span>{c.assignedTo ? (names[c.assignedTo] ?? "—") : "Unassigned"}</span>
                <span className={m.cls}>
                  {m.label}
                  {c.msLeft === null ? "" : c.msLeft < 0 ? ` · ${formatDuration(-c.msLeft)} over` : ` · ${formatDuration(c.msLeft)} left`}
                </span>
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-soft">As of {new Date(now).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" })} IST.</p>
    </div>
  );
}
