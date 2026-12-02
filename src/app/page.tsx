import type { Metadata } from "next";
import { safeNextPath } from "@/lib/auth/roles";
import { getAppSettings } from "@/lib/config/settings-cache";
import { authBanner } from "@/components/auth/banners";
import { LinkErrorFromHash } from "@/components/auth/link-error-from-hash";
import { SiteFooter } from "@/components/hv/brand";
import { DevModeProvider } from "@/components/hv/dev-mode";
import { Faqs, HowItWorks, KeepTheseReady } from "@/components/hv/info-sections";
import { LandingHelp, LandingHero } from "@/components/hv/landing";

export const metadata: Metadata = { title: "Become a supplier · Happy Vendors" };

/** Supplier landing page: email-link sign-in only (in a modal). Staff use /staff (footer + modal link). */
export default async function Home({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const next = safeNextPath(str("next")) ?? undefined;
  const settings = await getAppSettings();
  const banner = authBanner({ signed_out: str("signed_out"), error: str("error") }, "vendor", settings.session_policy.idle_timeout_minutes);
  // Arriving with a reason (signed out, expired link, a protected page to return to) opens sign-in at once.
  const openSignIn = !!(banner || next || str("signin"));

  return (
    <DevModeProvider available={settings.demo_mode}>
      <div className="flex min-h-full flex-col bg-white text-ink">
        <LinkErrorFromHash />
        <LandingHero next={next} banner={banner} openSignIn={openSignIn} />
        <main className="mx-auto grid w-full max-w-[111rem] gap-20 px-4 pb-10 md:px-[4.5rem] lg:px-[7.5rem]">
          <HowItWorks id="how" />
          <KeepTheseReady id="need" />
          <Faqs id="faqs" />
          <LandingHelp />
        </main>
        <SiteFooter staffHref={next ? `/staff?next=${encodeURIComponent(next)}` : "/staff"} helpHref="#help" />
      </div>
    </DevModeProvider>
  );
}
