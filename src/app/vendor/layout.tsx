import { requireRole } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { createClient } from "@/lib/supabase/server";
import { isDemoVendor } from "@/lib/vendor/demo";
import { IdleTimer } from "@/components/idle-timer";
import { DevModeProvider } from "@/components/hv/dev-mode";
import { VendorHeader } from "@/components/hv/vendor-header";

/** Supplier area: the Happy Vendors header, dev mode (demo mode only) and the idle timer. */
export default async function VendorLayout({ children }: LayoutProps<"/vendor">) {
  const profile = await requireRole(["vendor"], "/vendor");
  const supabase = await createClient(); // RLS: only this supplier's own rows
  const [settings, { data: vendor }, demoVendor] = await Promise.all([
    getAppSettings(),
    supabase.from("vendors").select("legal_name, status").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    isDemoVendor(profile.email),
  ]);
  const name = profile.fullName?.trim() || profile.email?.split("@")[0] || "Supplier";
  return (
    <DevModeProvider available={settings.demo_mode}>
      <div className="flex min-h-full flex-col bg-white text-ink">
        <VendorHeader name={name} company={vendor?.legal_name ?? null} unread={0} canStartOver={demoVendor} />
        <main className="mx-auto w-full max-w-[1776px] flex-1 px-4 pt-8 md:px-[72px] md:pt-14">{children}</main>
      </div>
      <IdleTimer timeoutMinutes={settings.session_policy.idle_timeout_minutes} />
    </DevModeProvider>
  );
}
