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
    variant === "soft" && "bg-white font-medium text-ink shadow-[0_1px_3px_rgba(0,0,0,0.06)] hover:bg-fill",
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
      <h1 className="text-[34px] leading-tight font-semibold tracking-tight text-ink sm:text-5xl lg:text-[56px]">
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
    <section aria-labelledby={id ? `${id}-h` : undefined} className={cn("rounded-[28px] bg-lilac px-5 py-7 md:rounded-[36px] md:px-12 md:py-12", className)}>
      <SectionHeading id={id ? `${id}-h` : undefined}>{title}</SectionHeading>
      {description ? <p className="mt-3 max-w-4xl text-sm text-ink/90 md:text-base">{description}</p> : null}
      <div className="mt-6 md:mt-8">{children}</div>
    </section>
  );
}

/** Small round icon holder used on document cards and "keep these ready" pills. */
export function IconDisc({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("grid size-14 shrink-0 place-items-center rounded-full bg-white text-brand md:size-[72px]", className)}>{children}</span>;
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
