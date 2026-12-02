import type { Metadata } from "next";
import Image from "next/image";
import { Mail } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { istDateTime } from "@/lib/vendor/status";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { SiteFooter } from "@/components/hv/brand";
import { PageTitle, TextLink } from "@/components/hv/ui";

export const metadata: Metadata = { title: "Notifications · Happy Vendors" };

/** Every message we have sent this supplier (the portal copy of each email), newest first. RLS: own rows only. */
export default async function VendorNotifications() {
  const supabase = await createClient();
  const { data: messages } = await supabase.from("messages").select("id, run_id, channel, subject, body, items, sent_at, delivery_status").order("sent_at", { ascending: false, nullsFirst: false }).limit(100);
  const portal = (messages ?? []).filter((m) => m.channel === "portal");
  const emailed = new Set((messages ?? []).filter((m) => m.channel === "email" && String(m.delivery_status).startsWith("sent")).map((m) => `${m.run_id}|${m.subject}`));

  return (
    <div className="grid gap-12">
      <div className="flex flex-wrap items-end gap-4">
        <PageTitle green="notifications" sub="Every email we send you also appears here.">
          Your
        </PageTitle>
        <div className="ml-auto">
          <RealtimeRefresh channel="vendor-notifications" subs={[{ table: "messages" }]} />
        </div>
      </div>
      {portal.length === 0 ? (
        <div className="grid justify-items-center gap-4 py-10 text-center">
          <Image src="/brand/empty-box.webp" alt="" width={200} height={208} className="h-auto w-[11.25rem]" />
          <p className="text-lg text-ink md:text-2xl">No messages yet</p>
          <p className="text-base text-soft md:text-lg">We’ll write here when your checks finish or our team decides.</p>
        </div>
      ) : (
        <ul className="grid gap-8">
          {portal.map((m) => {
            const items = (m.items ?? []) as { field: string | null; slot: string | null; message: string }[];
            return (
              <li key={m.id} className="grid gap-2 border-b border-dashed border-[#D5D5D5] pb-8 last:border-0">
                <p className="text-lg font-medium text-ink md:text-xl">{m.subject}</p>
                <p className="flex flex-wrap items-center gap-x-3 text-sm text-soft md:text-base">
                  {istDateTime(m.sent_at)}
                  {emailed.has(`${m.run_id}|${m.subject}`) && (
                    <span className="inline-flex items-center gap-1"><Mail aria-hidden className="size-4" /> also emailed</span>
                  )}
                </p>
                <p className="max-w-4xl text-base whitespace-pre-line text-ink/90 md:text-lg">{m.body}</p>
                {items.length > 0 && <TextLink href="/vendor/application" className="justify-self-start text-base md:text-lg">See what to fix</TextLink>}
              </li>
            );
          })}
        </ul>
      )}
      <SiteFooter />
    </div>
  );
}
