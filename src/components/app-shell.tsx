import type { ReactNode } from "react";
import type { CurrentProfile } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { IdleTimer } from "@/components/idle-timer";
import { SiteFooter } from "@/components/hv/brand";
import { DevModeProvider } from "@/components/hv/dev-mode";
import { StaffHeader } from "@/components/hv/staff-header";
import { loadPendingSpend } from "@/lib/invites/pending-spend";
import { createClient } from "@/lib/supabase/server";

/** Staff areas (requester, reviewer, admin): the Happy Vendors header, pinned footer, dev mode and idle timer. */
export async function AppShell({ profile, children }: { profile: CurrentProfile; children: ReactNode }) {
  const [settings, pendingSpend] = await Promise.all([
    getAppSettings(),
    profile.role === "admin" ? loadPendingSpend() : null,
  ]);
  let unread = 0;
  if (profile.role === "reviewer" || profile.role === "admin") {
    const supabase = await createClient(); // RLS: your own notifications
    const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).eq("recipient_id", profile.id).is("read_at", null);
    unread = count ?? 0;
  }
  const role = profile.role === "vendor" ? "requester" : profile.role;
  return (
    <DevModeProvider available={settings.demo_mode}>
      <div className="hv-staff flex min-h-full flex-col bg-white text-ink">
        <StaffHeader role={role} name={profile.fullName?.trim() || profile.email?.split("@")[0] || "Staff"} email={profile.email} unread={unread} pendingSpend={pendingSpend?.count ?? 0} />
        <main className="mx-auto w-full max-w-[111rem] flex-1 px-4 pt-8 pb-10 md:px-[4.5rem] md:pt-14">{children}</main>
        <SiteFooter helpHref={role === "requester" ? "/requests#help" : "/welcome"} />
      </div>
      <IdleTimer timeoutMinutes={settings.session_policy.idle_timeout_minutes} />
    </DevModeProvider>
  );
}
