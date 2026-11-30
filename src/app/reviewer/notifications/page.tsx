import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { DevOnly } from "@/components/hv/dev-mode";
import { H2, PageTitle } from "@/components/hv/ui";
import { cn } from "@/lib/utils";
import { markAllReadAction } from "./actions";
import { AvailabilityToggles } from "./availability";

const ist = (iso: string | null) => (iso ? `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST` : "");

/** In-app notifications (Section 7.1) + my availability (out of office, mute non-urgent emails). */
export default async function NotificationsPage() {
  const me = await requireRole(["reviewer", "admin"], "/reviewer/notifications");
  const supabase = await createClient();
  const [{ data: list }, { data: profile }] = await Promise.all([
    supabase.from("notifications").select("id, type, title, body, link, sent_at, read_at, email_status").eq("recipient_id", me.id).neq("email_status", "superseded").order("created_at", { ascending: false }).limit(100),
    supabase.from("profiles").select("is_out_of_office, mute_non_urgent").eq("id", me.id).single(),
  ]);
  const unread = (list ?? []).filter((n) => !n.read_at).length;

  return (
    <div className="grid max-w-[1100px] gap-12">
      <div className="flex flex-wrap items-end gap-4">
        <PageTitle green="notifications" sub={`${unread ? `${unread} unread` : "All read"} · every email we send you also appears here.`}>
          Your
        </PageTitle>
        <div className="ml-auto flex items-center gap-5">
          <RealtimeRefresh channel="notifications" subs={[{ table: "notifications" }]} />
          {unread > 0 && (
            <form action={markAllReadAction}>
              <button type="submit" className="text-base font-medium text-link underline underline-offset-4">Mark all read</button>
            </form>
          )}
        </div>
      </div>

      <section id="availability" aria-labelledby="avail-h" className="grid scroll-mt-28 gap-2 border-t border-dotted border-[#9A9A9A] pt-8">
        <H2 id="avail-h">My availability</H2>
        <AvailabilityToggles initial={{ outOfOffice: !!profile?.is_out_of_office, muteNonUrgent: !!profile?.mute_non_urgent }} />
      </section>

      <section aria-labelledby="inbox-h" className="grid gap-2 border-t border-dotted border-[#9A9A9A] pt-8">
        <H2 id="inbox-h">Inbox</H2>
        {!list?.length ? (
          <p className="py-6 text-lg text-ink/90 md:text-xl">Nothing yet. You’ll hear here when a case is assigned to you or a deadline gets close.</p>
        ) : (
          <ul>
            {list.map((n) => {
              const inner = (
                <>
                  <span aria-hidden className={cn("mt-2 size-2.5 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-brand")} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-base text-ink md:text-lg", !n.read_at && "font-semibold")}>
                      {n.title}
                      {!n.read_at && <span className="sr-only"> (unread)</span>}
                    </span>
                    <span className="block truncate text-sm text-soft md:text-base">{n.body}</span>
                    <DevOnly>
                      {n.email_status && <span className="block text-xs text-soft">Dev · email: {n.email_status}</span>}
                    </DevOnly>
                  </span>
                  <span className="shrink-0 pt-0.5 text-sm text-soft">{ist(n.sent_at)}</span>
                </>
              );
              return (
                <li key={n.id} className="border-b border-dotted border-[#9A9A9A] last:border-0">
                  {n.link ? (
                    <Link href={n.link} className="flex items-start gap-4 rounded-xl px-2 py-4 hover:bg-fill">{inner}</Link>
                  ) : (
                    <div className="flex items-start gap-4 px-2 py-4">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
