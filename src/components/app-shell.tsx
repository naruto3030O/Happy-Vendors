import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { signOut } from "@/app/actions/auth";
import type { CurrentProfile } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { IdleTimer } from "@/components/idle-timer";

type NavItem = { href: string; label: string };

const NAV: Record<CurrentProfile["role"], NavItem[]> = {
  vendor: [
    { href: "/vendor", label: "My application" },
    { href: "/vendor/apply", label: "Application form" },
  ],
  reviewer: [
    { href: "/reviewer", label: "Review queue" },
    { href: "/reviewer/runs", label: "Runs" },
  ],
  admin: [
    { href: "/admin", label: "Admin console" },
    { href: "/reviewer", label: "Review queue" },
    { href: "/reviewer/runs", label: "Runs" },
  ],
};

export async function AppShell({ profile, children }: { profile: CurrentProfile; children: ReactNode }) {
  const { session_policy } = await getAppSettings();
  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b bg-background">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="font-semibold tracking-tight">Happy Vendors</Link>
          <nav aria-label="Main" className="flex flex-wrap gap-4 text-sm">
            {NAV[profile.role].map((item) => (
              <Link key={item.href} href={item.href} className="text-muted-foreground hover:text-foreground">
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-muted-foreground sm:inline">{profile.fullName ?? profile.email}</span>
            <Badge variant="secondary" className="capitalize">{profile.role}</Badge>
            <form action={signOut}>
              <Button type="submit" variant="outline" size="sm">Sign out</Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
      <IdleTimer timeoutMinutes={session_policy.idle_timeout_minutes} />
    </div>
  );
}
