import type { Metadata } from "next";
import { SiteFooter } from "@/components/hv/brand";
import { Faqs, HowItWorks, KeepTheseReady } from "@/components/hv/info-sections";
import { PageTitle, TextLink } from "@/components/hv/ui";

export const metadata: Metadata = { title: "Help · Happy Vendors" };

export default function VendorHelp() {
  return (
    <div className="grid gap-16">
      <PageTitle green="help" sub={<>Answers to common questions. Your application is saved while you read — go back to <TextLink href="/vendor">My application</TextLink> any time.</>}>
        Need
      </PageTitle>
      <Faqs headingLevel="h2" />
      <KeepTheseReady />
      <HowItWorks />
      <section aria-labelledby="contact-h">
        <h2 id="contact-h" className="text-2xl font-semibold text-ink md:text-[1.875rem]">Still stuck?</h2>
        <p className="mt-2 max-w-4xl text-base text-ink md:text-xl">Reply to any email we’ve sent you and our procurement team will get back to you. Please don’t send bank details or documents by email — upload them here instead.</p>
      </section>
      <SiteFooter />
    </div>
  );
}
