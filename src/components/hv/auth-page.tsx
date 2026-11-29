import type { ReactNode } from "react";
import { getAppSettings } from "@/lib/config/settings-cache";
import { HeaderRule, Logo, SiteFooter } from "./brand";
import { DevModeProvider } from "./dev-mode";

/**
 * Signed-out staff pages (sign in, create password, forgot / reset password, vendor invite link):
 * logo header, content, pinned footer, and the Dev Mode switch when the admin's demo mode is on.
 */
export async function AuthPage({ children, aside, logoHref = "/staff" }: { children: ReactNode; aside?: ReactNode; logoHref?: string }) {
  const settings = await getAppSettings();
  return (
    <DevModeProvider available={settings.demo_mode}>
      <div className="flex min-h-full flex-col bg-white text-ink">
        <header className="mx-auto w-full max-w-[1776px] px-4 md:px-[72px]">
          <div className="py-4 md:py-6">
            <Logo href={logoHref} />
          </div>
          <HeaderRule />
        </header>
        <main className={`mx-auto grid w-full max-w-[1776px] flex-1 items-start gap-12 px-4 py-10 md:px-[72px] md:py-16 ${aside ? "lg:grid-cols-[minmax(0,640px)_1fr] lg:gap-20 xl:pl-[120px]" : "max-w-[760px]"}`}>
          <div className="grid content-start gap-8">{children}</div>
          {aside && <div className="hidden lg:block">{aside}</div>}
        </main>
        <SiteFooter helpHref="/#help" />
      </div>
    </DevModeProvider>
  );
}
