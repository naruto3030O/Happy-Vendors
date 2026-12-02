"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, LogOut } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { signOut } from "@/app/actions/auth";
import { cn } from "@/lib/utils";
import { HeaderRule, Logo } from "./brand";

type Role = "requester" | "reviewer" | "admin";
type Item = { href: string; label: string; match?: (p: string) => boolean; badge?: boolean };
type Group = { label: string; items: Item[] };

const NAV: Record<Role, (Item | Group)[]> = {
  requester: [{ href: "/requests", label: "My vendor requests" }],
  reviewer: [
    { href: "/reviewer", label: "Review queue", match: (p) => p === "/reviewer" || p.startsWith("/reviewer/cases") },
    { href: "/reviewer/runs", label: "Run history" },
    { href: "/reviewer/notifications", label: "Notifications", badge: true },
  ],
  admin: [
    { href: "/admin", label: "Dashboard", match: (p) => p === "/admin" },
    {
      label: "Review",
      items: [
        { href: "/reviewer", label: "Review queue", match: (p) => p === "/reviewer" || p.startsWith("/reviewer/cases") },
        { href: "/reviewer/runs", label: "Run history" },
      ],
    },
    {
      label: "People",
      items: [
        { href: "/admin/users", label: "Staff and users" },
        { href: "/admin/invites", label: "Vendor invites" },
        { href: "/requests", label: "Invite a vendor" },
      ],
    },
    {
      label: "Settings",
      items: [
        { href: "/admin/rules", label: "Verification rules" },
        { href: "/admin/checklist", label: "Reviewer checklist" },
        { href: "/admin/autonomy", label: "Autonomy, SLA and demo mode" },
        { href: "/admin/security", label: "Security policy" },
        { href: "/admin/partners", label: "Strategic partners" },
        { href: "/admin/audit", label: "Audit log" },
      ],
    },
    { href: "/reviewer/notifications", label: "Notifications", badge: true },
  ],
};

const ROLE_LABEL: Record<Role, string> = { requester: "Requester", reviewer: "Reviewer", admin: "Admin" };
const isActive = (i: Item, p: string) => (i.match ? i.match(p) : p === i.href || p.startsWith(`${i.href}/`));

/** Staff header: logo, the role's areas (admins get People and Settings menus), and the profile pill. */
export function StaffHeader({ role, name, email, unread, pendingSpend }: { role: Role; name: string; email: string | null; unread: number; pendingSpend: number }) {
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (role !== "admin") return;
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [role, router]);
  const nav = NAV[role];
  const flat = nav.flatMap((n) => ("items" in n ? n.items : [n]));
  const badge = (i: Item) =>
    i.badge && unread > 0 ? (
      <span className="ml-1.5 inline-grid min-w-6 place-items-center rounded-full bg-brand px-1.5 align-top text-xs font-semibold text-white">
        {unread}
        <span className="sr-only"> unread</span>
      </span>
    ) : null;
  const spendBadge = pendingSpend > 0 && (
    <span className="ml-1.5 inline-grid min-w-5 place-items-center rounded-full bg-red-700 px-1.5 text-xs font-semibold text-white">
      {pendingSpend}<span className="sr-only"> pending spend confirmations</span>
    </span>
  );
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm supports-[backdrop-filter]:bg-white/85">
      <div className="mx-auto flex h-16 w-full max-w-[111rem] items-center gap-4 px-4 md:px-[4.5rem]">
        <Logo href={flat[0].href} />
        <nav aria-label="Main" className="ml-6 hidden items-center gap-7 whitespace-nowrap lg:flex xl:ml-12 xl:gap-10">
          {nav.map((n) =>
            "items" in n ? (
              <NavMenu key={n.label} label={n.label} badge={n.label === "People" && spendBadge} active={n.items.some((i) => isActive(i, path))}>
                {n.items.map((i) => (
                  <Link key={i.href} href={i.href} role="menuitem" aria-current={isActive(i, path) ? "page" : undefined} className={cn("block px-5 py-3 text-base hover:bg-fill", isActive(i, path) && "font-medium text-link")}>
                    {i.label}{i.href === "/admin/invites" && spendBadge}
                  </Link>
                ))}
              </NavMenu>
            ) : (
              <Link key={n.href} href={n.href} aria-current={isActive(n, path) ? "page" : undefined} className={cn("relative py-2 text-base whitespace-nowrap", isActive(n, path) ? "font-medium text-ink" : "text-soft hover:text-ink")}>
                {n.label}
                {badge(n)}
                {isActive(n, path) && <span aria-hidden className="absolute inset-x-0 -bottom-0.5 h-[0.1875rem] rounded-full bg-brand" />}
              </Link>
            ),
          )}
        </nav>
        <Profile name={name} email={email} role={role} />
      </div>
      <nav aria-label="Main (small screens)" className="no-scrollbar flex gap-6 overflow-x-auto overscroll-x-contain px-4 pb-3 lg:hidden">
        {flat.map((i) => (
          <Link key={i.href} href={i.href} aria-current={isActive(i, path) ? "page" : undefined} className={cn("shrink-0 border-b-[0.1875rem] py-1 text-base", isActive(i, path) ? "border-brand font-medium text-ink" : "border-transparent text-soft")}>
            {i.label}
            {i.href === "/admin/invites" && spendBadge}
            {i.badge && unread > 0 ? ` (${unread})` : ""}
          </Link>
        ))}
      </nav>
      <div className="mx-auto max-w-[111rem] px-4 md:px-[4.5rem]">
        <HeaderRule />
      </div>
    </header>
  );
}

function useDismiss(open: boolean, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", h);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", h);
    };
  }, [open, close]);
  return box;
}

function NavMenu({ label, badge, active, children }: { label: string; badge?: ReactNode; active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss(open, () => setOpen(false));
  const path = usePathname();
  const [at, setAt] = useState(path);
  if (at !== path) {
    setAt(path);
    setOpen(false);
  }
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn("relative inline-flex items-center gap-1.5 py-2 text-base whitespace-nowrap", active ? "font-medium text-ink" : "text-soft hover:text-ink")}>
        {label}{badge}
        <ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} strokeWidth={1.75} />
        {active && <span aria-hidden className="absolute inset-x-0 -bottom-0.5 h-[0.1875rem] rounded-full bg-brand" />}
      </button>
      {open && (
        <div role="menu" className="hv-fade-in absolute left-0 z-40 mt-3 w-72 overflow-hidden rounded-2xl border border-line bg-white py-2 shadow-[0_0.5rem_1.875rem_rgba(0,0,0,0.12)]">
          {children}
        </div>
      )}
    </div>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

function Profile({ name, email, role }: { name: string; email: string | null; role: Role }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss(open, () => setOpen(false));
  return (
    <div ref={box} className="relative ml-auto">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex shrink-0 items-center gap-2.5 rounded-full border border-[#C9C9C9] py-1 pr-3 pl-1 text-left hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:pr-6">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-black text-sm font-semibold text-white">{initials(name)}</span>
        <span className="hidden sm:grid">
          <span className="text-sm leading-tight font-medium whitespace-nowrap text-ink">{name}</span>
          <span className="text-sm leading-tight text-soft">{ROLE_LABEL[role]}</span>
        </span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-ink transition-transform", open && "rotate-180")} strokeWidth={1.75} />
        <span className="sr-only">Account menu</span>
      </button>
      {open && (
        <div role="menu" className="hv-fade-in absolute right-0 z-40 mt-2 w-72 overflow-hidden rounded-2xl border border-line bg-white py-2 shadow-[0_0.5rem_1.875rem_rgba(0,0,0,0.12)]">
          <p className="truncate px-5 py-2 text-sm text-soft">{email}</p>
          {role !== "requester" && (
            <Link role="menuitem" href="/reviewer/notifications#availability" className="block px-5 py-3 text-base hover:bg-fill">
              Availability and email settings
            </Link>
          )}
          <form action={signOut}>
            <button role="menuitem" type="submit" className="flex w-full items-center gap-3 px-5 py-3 text-left text-base hover:bg-fill">
              <LogOut aria-hidden className="size-5" strokeWidth={1.5} /> Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
