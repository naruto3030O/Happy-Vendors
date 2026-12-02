/**
 * Text roles for the staff screens (one size per role, used everywhere instead of ad-hoc sizes):
 *   H1 56/600 (PageTitle) · H2 30/600 (H2/Section/Panel)
 *   TileLabel 16/500 dark · Metric 36/600 · Meta 14 muted (the only small grey text, with table headers)
 *   Insight 16 regular dark + info icon (what a number means)
 *   Table: header 14/500 muted · cell 16 · primary cell 16/600
 */
import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const textRole = {
  tileLabel: "text-base font-medium text-ink",
  metric: "text-[2.25rem] leading-none font-semibold text-ink tabular-nums",
  meta: "text-sm text-soft",
  th: "text-sm font-medium text-soft",
  td: "text-base text-ink",
  tdPrimary: "text-base font-semibold text-ink",
} as const;

export function TileLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn(textRole.tileLabel, className)}>{children}</p>;
}
export function Metric({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn(textRole.metric, className)}>{children}</p>;
}
/** Supporting line. Pass `reserve` to keep its height even when empty, so tiles line up. */
export function Meta({ children, className, reserve }: { children?: ReactNode; className?: string; reserve?: boolean }) {
  if (!children && !reserve) return null;
  return <p className={cn(textRole.meta, reserve && "min-h-5", className)}>{children ?? " "}</p>;
}

/** An explanation of what a number means: 16px, dark, with a small info icon. */
export function Insight({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 text-base text-ink", className)}>
      <Info aria-hidden className="mt-0.5 size-[1.125rem] shrink-0 text-link" strokeWidth={1.75} />
      <span>{children}</span>
    </p>
  );
}

/**
 * A number tile: label → number → meta line, top-aligned. The meta line's height is always
 * reserved, so numbers line up across a row whether or not a tile has one.
 */
export function NumberTile({ label, value, meta, className }: { label: ReactNode; value: ReactNode; meta?: ReactNode; className?: string }) {
  return (
    <div className={cn("grid content-start gap-2 rounded-3xl bg-lilac px-5 py-4", className)}>
      <TileLabel>{label}</TileLabel>
      <Metric>{value}</Metric>
      <Meta reserve>{meta}</Meta>
    </div>
  );
}

export type Column<T> = {
  key: string;
  label: ReactNode;
  /** CSS grid track, e.g. "minmax(0,2fr)" or "120px". Header and rows use the same template. */
  width?: string;
  align?: "left" | "right";
  primary?: boolean;
  render: (row: T) => ReactNode;
};

/**
 * A table whose header and rows share ONE column template, so values sit exactly under their
 * headings; numeric columns are right-aligned in both. On phones each row stacks, with the
 * column label shown beside each value.
 */
export function DataTable<T>({ columns, rows, rowKey, empty, className }: { columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; empty?: ReactNode; className?: string }) {
  if (!rows.length) return empty ? <p className="text-lg text-ink/90">{empty}</p> : null;
  const template = columns.map((c) => c.width ?? "minmax(0,1fr)").join(" ");
  return (
    <div role="table" className={cn("grid", className)}>
      <div role="row" className="hidden gap-x-6 border-b border-[#E6E6E6] pb-2 md:grid" style={{ gridTemplateColumns: template }}>
        {columns.map((c) => (
          <span key={c.key} role="columnheader" className={cn(textRole.th, c.align === "right" && "text-right")}>
            {c.label}
          </span>
        ))}
      </div>
      {rows.map((r) => (
        <div key={rowKey(r)} role="row" className="grid gap-x-6 gap-y-1 border-b border-[#E6E6E6] py-3 last:border-0 max-md:!grid-cols-1 md:items-center" style={{ gridTemplateColumns: template }}>
          {columns.map((c) => (
            <div key={c.key} role="cell" className={cn("min-w-0", c.primary ? textRole.tdPrimary : textRole.td, c.align === "right" && "md:text-right")}>
              <span className={cn(textRole.th, "mr-2 md:hidden")}>{typeof c.label === "string" && c.label ? `${c.label}:` : null}</span>
              {c.render(r)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
