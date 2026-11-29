import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { Panel } from "@/components/dashboard/widgets";
import { availabilityAction, markAllReadAction } from "./actions";
import { PageTitle } from "@/components/hv/ui";

const ist = (iso: string | null) => (iso ? `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST` : "");
const ICON: Record<string, string> = { assigned: "📥", reassigned: "🔁", reminder_50: "⏰", urgent_80: "⚠️", breach_escalation: "⛔", daily_digest: "📋" };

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
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <PageTitle green="notifications">Your</PageTitle>
          <p className="text-sm text-muted-foreground">{unread} unread · every email we send you also appears here.</p>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <RealtimeRefresh channel="notifications" subs={[{ table: "notifications" }]} />
          {unread > 0 && (
            <form action={markAllReadAction}>
              <Button type="submit" variant="outline" size="sm">Mark all read</Button>
            </form>
          )}
        </div>
      </div>

      <Panel title="My availability" id="availability">
        <form action={async (fd) => { "use server"; await availabilityAction(fd); }} className="grid gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="out_of_office" defaultChecked={profile?.is_out_of_office} /> I&apos;m out of office — move my open cases to someone available and skip me for new ones
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="mute_non_urgent" defaultChecked={profile?.mute_non_urgent} /> Mute non-urgent emails (assignments, 50 % reminders, digest). Urgent and breach emails always arrive.
          </label>
          <Button type="submit" size="sm" className="justify-self-start">Save</Button>
        </form>
      </Panel>

      <Panel title="Inbox">
        {!list?.length ? (
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        ) : (
          <ul className="grid gap-2">
            {list.map((n) => (
              <li key={n.id} className={`rounded-md border p-2 text-sm ${n.read_at ? "" : "border-primary/60 bg-primary/5"}`}>
                <p className="font-medium">
                  <span aria-hidden>{ICON[n.type] ?? "•"} </span>
                  {n.link ? <Link href={n.link} className="font-medium text-link underline underline-offset-4">{n.title}</Link> : n.title}
                  {!n.read_at && <span className="ml-2 text-xs text-primary">new</span>}
                </p>
                <p className="whitespace-pre-line text-muted-foreground">{n.body}</p>
                <p className="text-xs text-muted-foreground">{ist(n.sent_at)}{n.email_status ? ` · email: ${n.email_status}` : ""}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
