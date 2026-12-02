import type { ReactNode } from "react";
import { getAppSettings } from "@/lib/config/settings-cache";
import { HeaderRule, Logo, SiteFooter } from "./brand";
import { DevModeProvider } from "./dev-mode";
import { HeroLayout } from "./hero-art";

/**
 * Signed-out staff pages (sign in, create password, forgot / reset password, vendor invite link):
 * logo header, content, pinned footer, and the Dev Mode switch when the admin's demo mode is on.
 * With `aside` the page uses the landing hero layout (content left, art right, vertically centred).
 */
export async function AuthPage({ children, aside, logoHref = "/staff" }: { children: ReactNode; aside?: ReactNode; logoHref?: string }) {
  const settings = await getAppSettings();
  return (
    <DevModeProvider available={settings.demo_mode}>
      <div className="flex min-h-full flex-col bg-white text-ink">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm supports-[backdrop-filter]:bg-white/85">
          <div className="mx-auto flex h-16 w-full max-w-[111rem] items-center px-4 md:px-[4.5rem]">
            <Logo href={logoHref} />
          </div>
          <div className="mx-auto max-w-[111rem] px-4 md:px-[4.5rem]">
            <HeaderRule />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[111rem] flex-1 px-4 py-10 md:px-[4.5rem] md:py-14">
          {aside ? <HeroLayout art={aside}>{children}</HeroLayout> : <div className="grid w-full max-w-[47.5rem] content-start gap-8 lg:pl-12">{children}</div>}
        </main>
        <SiteFooter helpHref="/#help" />
      </div>
    </DevModeProvider>
  );
}
