import type { ReactNode } from "react";
import { HeaderRule, Logo, SiteFooter } from "./brand";
import { PageTitle } from "./ui";

/** A simple public page (Privacy, Terms) with the supplier header and footer. */
export function PlainPage({ title, green, children }: { title: string; green: string; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-white text-ink">
      <header className="mx-auto w-full max-w-[1776px] px-4 pt-4 md:px-[72px] md:pt-6">
        <div className="pb-4 md:pb-6">
          <Logo />
        </div>
        <HeaderRule />
      </header>
      <main className="mx-auto grid w-full max-w-[1100px] flex-1 content-start gap-8 px-4 py-12 md:py-16">
        <PageTitle green={green}>{title}</PageTitle>
        <div className="grid gap-5 text-base text-ink/90 md:text-lg">{children}</div>
      </main>
      <SiteFooter helpHref="/#help" />
    </div>
  );
}
