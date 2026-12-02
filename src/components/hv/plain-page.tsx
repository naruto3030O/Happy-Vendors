import type { ReactNode } from "react";
import { HeaderRule, Logo, SiteFooter } from "./brand";
import { PageTitle } from "./ui";

/** A simple public page (Privacy, Terms) with the supplier header and footer. */
export function PlainPage({ title, green, children }: { title: string; green: string; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-white text-ink">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm supports-[backdrop-filter]:bg-white/85">
        <div className="mx-auto flex h-16 w-full max-w-[111rem] items-center px-4 md:px-[4.5rem]">
          <Logo />
        </div>
        <div className="mx-auto max-w-[111rem] px-4 md:px-[4.5rem]">
          <HeaderRule />
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-[68.75rem] flex-1 content-start gap-8 px-4 py-12 md:py-16">
        <PageTitle green={green}>{title}</PageTitle>
        <div className="grid gap-5 text-base text-ink/90 md:text-lg">{children}</div>
      </main>
      <SiteFooter helpHref="/#help" />
    </div>
  );
}
