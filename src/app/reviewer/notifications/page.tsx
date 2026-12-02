import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clearClosedCaseNotifications } from "@/lib/review/sla";
import { openCases } from "@/lib/review/assign";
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
  // Never show "Action required" for a case that has since been decided or closed.
  await clearClosedCaseNotifications(createAdminClient(), { recipientId: me.id });
  const supabase = await createClient();
  const [{ data: list }, { data: profile }] = await Promise.all([
    supabase.from("notifications").select("id, type, title, body, link, sent_at, read_at, email_status, run_id").eq("recipient_id", me.id).neq("email_status", "superseded").order("created_at", { ascending: false }).limit(100),
    supabase.from("profiles").select("is_out_of_office, mute_non_urgent").eq("id", me.id).single(),
  ]);
  // Notifications about a case that is no longer open (decided, resubmitted) aren't actions any more:
  // they move to a collapsed "Closed cases" list instead of reading "Action required".
  const open = new Set((await openCases(supabase)).map((c) => c.runId));
  const ACTION_TYPES = new Set(["assigned", "reassigned", "reminder_50", "urgent_80", "breach_escalation"]);
  const isClosed = (n: { type: string; run_id: string | null }) => ACTION_TYPES.has(n.type) && !!n.run_id && !open.has(n.run_id);
  const current = (list ?? []).filter((n) => !isClosed(n));
  const closed = (list ?? []).filter((n) => isClosed(n));
  const unread = current.filter((n) => !n.read_at).length;

  return (
    <div className="grid max-w-[68.75rem] gap-12">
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

      <section id="availability" aria-labelledby="avail-h" className="grid scroll-mt-28 gap-4 border-t border-dotted border-[#9A9A9A] pt-8">
        <div className="grid gap-2">
          <H2 id="avail-h">My availability</H2>
          <p className="text-base text-ink/80 md:text-lg">Away cases go to other reviewers; urgent and escalation emails are never muted.</p>
        </div>
        <AvailabilityToggles initial={{ outOfOffice: !!profile?.is_out_of_office, muteNonUrgent: !!profile?.mute_non_urgent }} />
      </section>

      <section aria-labelledby="inbox-h" className="grid gap-4 border-t border-dotted border-[#9A9A9A] pt-8">
        <div className="grid gap-2">
          <H2 id="inbox-h">
            Inbox<span className="ml-3 align-middle text-base font-normal text-soft md:text-lg">{current.length} {current.length === 1 ? "notification" : "notifications"}</span>
          </H2>
          <p className="text-base text-ink/80 md:text-lg">Cases assigned to you, and reminders as their deadlines get close.</p>
        </div>
        {!current.length ? (
          <p className="py-6 text-lg text-ink/90 md:text-xl">Nothing needs you right now. You’ll hear here when a case is assigned to you or a deadline gets close.</p>
        ) : (
          <ul>{current.map((n) => <InboxRow key={n.id} n={n} />)}</ul>
        )}
        {closed.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-base font-medium text-link underline underline-offset-4">Closed cases ({closed.length})</summary>
            <p className="mt-2 text-base text-soft">These cases have been decided or sent back to the vendor — nothing to do.</p>
            <ul className="opacity-70">{closed.map((n) => <InboxRow key={n.id} n={n} closed />)}</ul>
          </details>
        )}
      </section>
    </div>
  );
}

type Row = { id: string; title: string; body: string | null; link: string | null; sent_at: string | null; read_at: string | null; email_status: string | null };

function InboxRow({ n, closed }: { n: Row; closed?: boolean }) {
  const unread = !n.read_at && !closed;
  const inner = (
    <>
      <span aria-hidden className={cn("mt-2 size-2.5 shrink-0 rounded-full", unread ? "bg-brand" : "bg-transparent")} />
      <span className="min-w-0 flex-1">
        <span className={cn("block text-base text-ink", unread && "font-semibold")}>
          {closed ? n.title.replace(/^Action required: /, "") : n.title}
          {closed && <span className="ml-2 text-sm font-normal text-soft">· case closed</span>}
          {unread && <span className="sr-only"> (unread)</span>}
        </span>
        <span className="mt-0.5 block text-base text-ink/80">{n.body}</span>
        <span className="mt-1 block text-sm text-soft">{ist(n.sent_at)}</span>
        <DevOnly>{n.email_status && <span className="block text-sm text-soft">Dev · email: {n.email_status}</span>}</DevOnly>
      </span>
    </>
  );
  return (
    <li className="border-b border-dotted border-[#9A9A9A] last:border-0">
      {n.link ? (
        <Link href={n.link} className="flex items-start gap-4 rounded-xl px-2 py-4 hover:bg-fill">{inner}</Link>
      ) : (
        <div className="flex items-start gap-4 px-2 py-4">{inner}</div>
      )}
    </li>
  );
}
