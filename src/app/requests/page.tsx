import type { Metadata } from "next";
import Image from "next/image";
import { CircleAlert, CircleCheck, CircleDashed, CircleX, Clock, Send } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { istToday } from "@/lib/time";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { loadActiveRules } from "@/lib/config/active";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { istDate } from "@/lib/vendor/status";
import { Banner } from "@/components/auth/banners";
import { H2, PageTitle, Section } from "@/components/hv/ui";
import { cn } from "@/lib/utils";
import { cancelInviteAction, resendInviteAction } from "./actions";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "My vendor requests · Happy Vendors" };

type Row = { id: string; company_name: string; contact_email: string; needed_by: string; category: string; status: string; spend_status: string; expires_at: string; created_at: string; vendor_status: string | null; urgent_justification: string | null };
type Tone = "muted" | "progress" | "action" | "ok" | "bad";

function progress(r: Row, now: number): { text: string; tone: Tone } {
  if (r.status === "cancelled") return { text: "Cancelled", tone: "muted" };
  if (r.status === "sent") return new Date(r.expires_at).getTime() < now ? { text: "Link expired — resend it", tone: "action" } : { text: "Invite sent — waiting for the vendor", tone: "progress" };
  const v: Record<string, { text: string; tone: Tone }> = {
    draft: { text: "Vendor is filling in the application", tone: "progress" },
    processing: { text: "Automated checks running", tone: "progress" },
    needs_review: { text: "With a reviewer", tone: "progress" },
    pending: { text: "Waiting for the vendor to fix something", tone: "action" },
    approved: { text: "Approved — ready to use", tone: "ok" },
    rejected: { text: "Not approved", tone: "bad" },
  };
  return v[r.vendor_status ?? "draft"] ?? { text: "In progress", tone: "progress" };
}

function ProgressText({ text, tone }: { text: string; tone: Tone }) {
  const Icon = tone === "ok" ? CircleCheck : tone === "bad" ? CircleX : tone === "action" ? CircleAlert : tone === "muted" ? CircleDashed : Clock;
  return (
    <span className={cn("inline-flex items-start gap-2", tone === "ok" && "text-link", tone === "bad" && "text-[#C62828]", tone === "action" && "text-[#9A5B00]", tone === "muted" && "text-soft")}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
      {text}
    </span>
  );
}

const STEPS = [
  { n: "01", title: "You invite", text: "Tell us who, by when and why. The vendor gets a one-time link." },
  { n: "02", title: "They apply", text: "Their form starts with your details. Our AI checks their documents." },
  { n: "03", title: "A reviewer decides", text: "Urgent invites go first — with exactly the same checks as everyone." },
];

/**
 * Requester area: invite a vendor and follow your own invites. Requesters see only their invites and
 * the vendor's overall status (RLS view my_vendor_invites) — no findings, documents or bank details.
 */
export default async function RequestsPage({ searchParams }: PageProps<"/requests">) {
  const me = await requireRole(["requester", "admin"], "/requests");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } =
    me.role === "requester"
      ? await supabase.from("my_vendor_invites").select("*").order("created_at", { ascending: false })
      : await supabase.from("vendor_invites").select("id, company_name, contact_email, needed_by, category, status, spend_status, expires_at, created_at, urgent_justification, vendor_id").eq("requested_by", me.id).order("created_at", { ascending: false });
  let list = (data ?? []) as Row[];
  if (me.role === "admin" && list.length) {
    const { data: vs } = await supabase.from("vendors").select("id, status").in("id", (data ?? []).map((d) => (d as { vendor_id: string | null }).vendor_id).filter(Boolean) as string[]);
    list = list.map((r) => ({ ...r, vendor_status: vs?.find((v) => v.id === (r as unknown as { vendor_id: string }).vendor_id)?.status ?? null }));
  }
  // Requesters can't read rules_config (RLS); only the two invite thresholds are read here, server-side.
  const { rules } = await loadActiveRules(createAdminClient());
  const inv = { ...DEFAULT_RULES.invites, ...((rules as { invites?: object }).invites ?? {}) } as typeof DEFAULT_RULES.invites;
  const today = istToday();
  const now = new Date(`${today}T12:00:00+05:30`).getTime();
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const firstName = (me.fullName ?? "").trim().split(/\s+/)[0];

  return (
    <div className="grid gap-12 md:gap-16">
      <PageTitle green="requests" sub={<>{firstName ? `Hi ${firstName}. ` : ""}Invite a vendor your team needs and follow where their application is. Reviewers check every vendor the same way; you can&apos;t review or approve a vendor you invited.</>}>
        My vendor
      </PageTitle>
      {str("error") && <Banner tone="error">{str("error")}</Banner>}
      {str("resent") && <Banner tone="info">A fresh invite link was sent; the old one no longer works.</Banner>}
      {str("demo_link") && (
        <div className="hv-gradient grid gap-2 rounded-2xl p-5">
          <p className="text-base text-[#3F3F3F]"><span className="font-medium">Demo</span> – the new invite link:</p>
          <input readOnly value={str("demo_link")} aria-label="New vendor invite link" className="h-12 rounded-xl bg-white px-4" />
        </div>
      )}

      <Section title="Invite a vendor" id="invite" lead="Tell us who you need, by when and why. The vendor gets a one-time link to apply.">
        <InviteForm urgentWithinDays={inv.urgent_within_days} spendThreshold={inv.spend_confirm_above_inr} today={today} />
      </Section>

      <Section title="My invites" count={`${list.length} ${list.length === 1 ? "invite" : "invites"}`} id="mine" lead="Where each vendor you invited is now.">
        {!list.length ? (
          <div className="grid justify-items-center gap-3 py-6 text-center">
            <Image src="/brand/empty-box.webp" alt="" width={180} height={187} className="h-auto w-[10rem]" />
            <p className="text-lg text-ink md:text-xl">No invites yet</p>
            <p className="text-base text-soft">Invite your first vendor above — you’ll follow their progress here.</p>
          </div>
        ) : (
          <div className="grid gap-3">
            <div aria-hidden className="hidden gap-x-8 px-6 text-sm font-medium text-soft md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_9rem]">
              <span>Vendor</span>
              <span>Request</span>
              <span>Status</span>
              <span className="text-right">Actions</span>
            </div>
          <ul className="grid gap-3">
            {list.map((r) => (
              <li key={r.id} className="grid items-center gap-x-8 gap-y-3 rounded-3xl bg-lilac py-4 pr-6 pl-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_9rem]">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-ink">{r.company_name}</p>
                  <p className="text-sm break-all text-soft">{r.contact_email}</p>
                </div>
                {/* The request, grouped apart from who the vendor is. */}
                <div className="text-base text-ink">
                  <p>
                    Needed by {istDate(`${r.needed_by}T00:00:00+05:30`)}
                    {r.urgent_justification && <span className="ml-2 text-sm text-[#9A5B00]">Urgent</span>}
                  </p>
                  <p className="text-sm text-soft">
                    Supplies {r.category}
                    {r.spend_status === "unverified" && <span className="text-[#9A5B00]"> · spend awaiting admin</span>}
                    {r.spend_status === "confirmed" && <span className="text-link"> · spend confirmed</span>}
                  </p>
                </div>
                <div className="text-base">
                  <ProgressText {...progress(r, now)} />
                </div>
                <div className="flex gap-5 md:justify-end">
                  {r.status === "sent" && (
                    <>
                      <form action={resendInviteAction}>
                        <input type="hidden" name="id" value={r.id} />
                        <button type="submit" className="inline-flex items-center gap-1.5 font-medium text-link underline underline-offset-4">
                          <Send aria-hidden className="size-4" /> Resend<span className="sr-only"> invite to {r.company_name}</span>
                        </button>
                      </form>
                      <form action={cancelInviteAction}>
                        <input type="hidden" name="id" value={r.id} />
                        <button type="submit" className="text-soft underline underline-offset-4 hover:text-ink">Cancel<span className="sr-only"> invite to {r.company_name}</span></button>
                      </form>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          </div>
        )}
      </Section>

      <section id="help" aria-labelledby="how-h" className="scroll-mt-28 border-t border-dotted border-[#9A9A9A] pt-8">
        <H2 id="how-h">How it works</H2>
        <ol className="mt-8 grid gap-8 md:grid-cols-3">
          {STEPS.map((s) => (
            <li key={s.n}>
              <span aria-hidden className="block text-5xl font-semibold text-brand md:text-[3.75rem]">{s.n}</span>
              <p className="mt-2 text-xl font-medium text-ink md:text-2xl">{s.title}</p>
              <p className="mt-1 text-base text-ink md:text-xl">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
