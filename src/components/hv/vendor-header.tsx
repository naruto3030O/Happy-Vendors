"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, LogOut, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/app/actions/auth";
import { startNewDemoApplication } from "@/app/vendor/actions";
import { cn } from "@/lib/utils";
import { HeaderRule, Logo } from "./brand";
import { useDevMode } from "./dev-mode";

const NAV = [
  { href: "/vendor", label: "My application", match: (p: string) => p === "/vendor" || p.startsWith("/vendor/application") },
  { href: "/vendor/notifications", label: "Notifications", match: (p: string) => p.startsWith("/vendor/notifications") },
  { href: "/vendor/help", label: "Help", match: (p: string) => p.startsWith("/vendor/help") },
];

/**
 * Signed-in supplier header: logo, the three areas, and the profile pill (name + company) with
 * Sign out. The form steps (/vendor/apply, /vendor/fix) hide the nav to keep the vendor on task.
 */
export function VendorHeader({ name, company, unread, canStartOver }: { name: string; company: string | null; unread: number; canStartOver: boolean }) {
  const path = usePathname();
  const focusMode = path.startsWith("/vendor/apply") || path.startsWith("/vendor/fix");
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm supports-[backdrop-filter]:bg-white/85">
      <div className="mx-auto flex h-16 w-full max-w-[1776px] items-center gap-4 px-4 md:px-[72px]">
        <Logo href="/vendor" />
        {!focusMode && (
          <nav aria-label="Main" className="ml-6 hidden items-center gap-10 md:flex xl:ml-16 xl:gap-12">
            {NAV.map((n) => {
              const active = n.match(path);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={cn("relative py-2 text-base", active ? "font-medium text-ink" : "text-soft hover:text-ink")}
                >
                  {n.label}
                  {n.href === "/vendor/notifications" && unread > 0 && (
                    <span className="ml-1.5 inline-grid min-w-6 place-items-center rounded-full bg-brand px-1.5 align-top text-xs font-semibold text-white">
                      {unread}
                      <span className="sr-only"> new</span>
                    </span>
                  )}
                  {active && <span aria-hidden className="absolute inset-x-0 -bottom-0.5 h-[3px] rounded-full bg-brand" />}
                </Link>
              );
            })}
          </nav>
        )}
        <ProfileMenu name={name} company={company} canStartOver={canStartOver} />
      </div>
      {!focusMode && (
        <nav aria-label="Main (mobile)" className="flex gap-6 overflow-x-auto px-4 pb-3 md:hidden">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={n.match(path) ? "page" : undefined} className={cn("shrink-0 border-b-[3px] py-1 text-base", n.match(path) ? "border-brand font-medium text-ink" : "border-transparent text-soft")}>
              {n.label}
              {n.href === "/vendor/notifications" && unread > 0 ? ` (${unread})` : ""}
            </Link>
          ))}
        </nav>
      )}
      <div className="mx-auto max-w-[1776px] px-4 md:px-[72px]">
        <HeaderRule />
      </div>
    </header>
  );
}

function initials(name: string) {
  const parts = name.replace(/\(.*\)/, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

function ProfileMenu({ name, company, canStartOver }: { name: string; company: string | null; canStartOver: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { on: dev } = useDevMode();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={box} className="relative ml-auto">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex max-w-[300px] items-center gap-2.5 rounded-full border border-[#C9C9C9] py-1 pr-3 pl-1 text-left hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:pr-6"
      >
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-black text-sm font-semibold text-white">{initials(name)}</span>
        <span className="hidden min-w-0 sm:grid">
          <span className="truncate text-sm leading-tight font-medium text-ink">{name}</span>
          {company && <span className="truncate text-sm leading-tight text-soft">{company}</span>}
        </span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-ink transition-transform", open && "rotate-180")} strokeWidth={1.75} />
        <span className="sr-only">Account menu</span>
      </button>
      {open && (
        <div role="menu" className="hv-fade-in absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-2xl border border-line bg-white py-2 shadow-[0_8px_30px_rgba(0,0,0,0.12)]">
          <p className="px-4 py-2 text-sm text-soft sm:hidden">{name}{company ? ` · ${company}` : ""}</p>
          {dev && canStartOver && (
            <form action={startNewDemoApplication}>
              <button role="menuitem" type="submit" className="flex w-full items-center gap-3 px-4 py-3 text-left text-base hover:bg-fill">
                <RotateCcw aria-hidden className="size-5" strokeWidth={1.5} /> Start a new test application
              </button>
            </form>
          )}
          <form action={signOut}>
            <button role="menuitem" type="submit" className="flex w-full items-center gap-3 px-4 py-3 text-left text-base hover:bg-fill">
              <LogOut aria-hidden className="size-5" strokeWidth={1.5} /> Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
