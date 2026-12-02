/**
 * Happy Vendors design primitives (vendor-facing screens). Plain building blocks only: pill buttons,
 * the lilac section card with its dashed heading rule, headings with one green word, and the green
 * underlined "tappable text". No decorative boxes — information sits on the page.
 */
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

type Variant = "dark" | "outline" | "soft" | "ghost";
type Size = "sm" | "md" | "lg";

export function btn(variant: Variant = "dark", size: Size = "md", extra?: string) {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-full whitespace-nowrap transition-colors select-none",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
    "disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45",
    size === "sm" && "h-10 px-5 text-sm",
    size === "md" && "h-12 px-7 text-base",
    size === "lg" && "h-14 px-10 text-lg",
    variant === "dark" && "bg-ink text-white hover:bg-black",
    variant === "outline" && "border border-ink bg-white text-ink hover:bg-fill",
    variant === "soft" && "bg-white font-medium text-ink shadow-[0_1px_0.1875rem_rgba(0,0,0,0.06)] hover:bg-fill",
    variant === "ghost" && "text-ink hover:bg-fill",
    extra,
  );
}

/** Green underlined text action ("Edit", "Change", "Staff log-in"). */
export const linkText = "font-medium text-link underline underline-offset-4 decoration-1 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand rounded-sm";

export function TextLink({ className, ...props }: ComponentProps<typeof Link>) {
  return <Link {...props} className={cn(linkText, className)} />;
}

export function TextButton({ className, type = "button", ...props }: ComponentProps<"button">) {
  return <button type={type} {...props} className={cn(linkText, "cursor-pointer disabled:opacity-50", className)} />;
}

/** "Upload **documents**": a page title whose last word (or any `green` part) is brand green. */
export function PageTitle({ children, green, sub, className }: { children: ReactNode; green?: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-3", className)}>
      <h1 className="text-[2.125rem] leading-tight font-semibold tracking-tight text-ink sm:text-5xl lg:text-[3.5rem]">
        {children}
        {green ? <> <span className="text-brand">{green}</span></> : null}
      </h1>
      {sub ? <div className="text-base text-ink/90 md:text-lg">{sub}</div> : null}
    </div>
  );
}

/** "COMPANY DETAILS ------" */
export function SectionHeading({ children, as: Tag = "h2", id, className }: { children: ReactNode; as?: "h2" | "h3"; id?: string; className?: string }) {
  return (
    <Tag id={id} className={cn("flex items-center gap-4 text-lg font-medium tracking-wide text-ink uppercase md:text-2xl", className)}>
      <span className="shrink-0">{children}</span>
      <span aria-hidden className="h-0 flex-1 border-t border-dashed border-[#BDBDBD]" />
    </Tag>
  );
}

export function SectionCard({ title, description, children, className, id }: { title: ReactNode; description?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section aria-labelledby={id ? `${id}-h` : undefined} className={cn("rounded-[1.75rem] bg-lilac px-5 py-7 md:rounded-[2.25rem] md:px-12 md:py-12", className)}>
      <SectionHeading id={id ? `${id}-h` : undefined}>{title}</SectionHeading>
      {description ? <p className="mt-3 max-w-4xl text-sm text-ink/90 md:text-base">{description}</p> : null}
      <div className="mt-6 md:mt-8">{children}</div>
    </section>
  );
}

/** Small round icon holder used on document cards and "keep these ready" pills. */
export function IconDisc({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("grid size-14 shrink-0 place-items-center rounded-full bg-white text-brand md:size-[4.5rem]", className)}>{children}</span>;
}

/** Status / problem text: icon + words, never colour alone. */
export function Note({ tone = "muted", icon, children, className, role }: { tone?: "muted" | "error" | "warn" | "ok" | "link"; icon?: ReactNode; children: ReactNode; className?: string; role?: "status" | "alert" }) {
  return (
    <p
      role={role}
      className={cn(
        "flex items-start gap-2 text-sm md:text-base",
        tone === "muted" && "text-soft",
        tone === "error" && "text-[#C62828]",
        tone === "warn" && "text-[#9A5B00]",
        tone === "ok" && "text-link",
        tone === "link" && "text-link",
        className,
      )}
    >
      {icon ? <span aria-hidden className="mt-0.5 shrink-0 [&>svg]:size-[1.1em]">{icon}</span> : null}
      <span>{children}</span>
    </p>
  );
}

/* ───────────── Staff design system (measured from the vendor flow; UI_FIX.md Section 1) ───────────── */

/** Section title: 30px / 40px, weight 600, sentence case. */
export function H2({ children, id, className }: { children: ReactNode; id?: string; className?: string }) {
  return (
    <h2 id={id} className={cn("text-2xl leading-tight font-semibold text-ink md:text-[1.875rem] md:leading-[2.5rem]", className)}>
      {children}
    </h2>
  );
}

/** Lead text under a title or for an empty state: 18–20px. */
export function Lead({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-lg text-ink/90 md:text-xl", className)}>{children}</p>;
}

/**
 * A page section on white: a dotted divider, the H2, then any section buttons BELOW the heading
 * (never on top of it), then the content. Replaces boxed panels.
 */
export function Section({
  title,
  lead,
  count,
  action,
  children,
  id,
  className,
  divider = true,
}: {
  title: ReactNode;
  /** One line saying what the section is for: 8px under the title, 20px above the content. */
  lead?: ReactNode;
  /** Record count beside the title, e.g. "12 records". */
  count?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  id?: string;
  className?: string;
  divider?: boolean;
}) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className={cn("grid min-w-0 scroll-mt-28 content-start gap-5", divider && "border-t border-dotted border-[#9A9A9A] pt-8", className)}>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <H2 id={id ? `${id}-h` : undefined}>
            {title}
            {count !== undefined && count !== null ? <span className="ml-3 align-middle text-base font-normal text-soft md:text-lg">{count}</span> : null}
          </H2>
          {action ? <div className="flex flex-wrap items-center gap-3">{action}</div> : null}
        </div>
        {lead ? <p className="text-base text-ink/80 md:text-lg">{lead}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A lilac row (like the vendor flow's document chips and application rows). */
export function ItemRow({ children, className, as: Tag = "div" }: { children: ReactNode; className?: string; as?: "div" | "li" }) {
  return <Tag className={cn("rounded-3xl bg-lilac py-4 pr-6 pl-5", className)}>{children}</Tag>;
}

/** A small lilac number tile: 14px muted label on one line, 30px number. */
export function Tile({ label, value, hint, className }: { label: string; value: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={cn("grid content-between gap-2 rounded-3xl bg-lilac px-5 py-4", className)}>
      <p className="text-sm whitespace-nowrap text-soft">{label}</p>
      <p className="text-[1.875rem] leading-none font-semibold text-ink tabular-nums">{value}</p>
      {hint ? <p className="text-sm text-soft">{hint}</p> : null}
    </div>
  );
}
