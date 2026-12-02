import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { Banner } from "@/components/auth/banners";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/dashboard/widgets";
import { reviewSpendAction } from "../actions";
import { PageTitle } from "@/components/hv/ui";
import { DataTable } from "@/components/hv/text";

const day = (iso: string) => new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).replace(",", "");

const inr = (n: number) => (n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(2)} L` : `₹${n.toLocaleString("en-IN")}`);

/** Every vendor invite (Phase 7.5); admins confirm or reject large requester-entered spend. Audited. */
export default async function AdminInvitesPage({ searchParams }: PageProps<"/admin/invites">) {
  await requireRole(["admin"], "/admin/invites");
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: invites }, { data: people }] = await Promise.all([
    supabase.from("vendor_invites").select("id, company_name, contact_email, needed_by, category, expected_annual_spend_inr, reason, urgent_justification, spend_status, status, requested_by, vendor_id, created_at").order("created_at", { ascending: false }).limit(300),
    supabase.from("profiles").select("id, full_name"),
  ]);
  const name = (id: string) => people?.find((p) => p.id === id)?.full_name ?? "—";
  const needsConfirmation = (invite: { status: string; spend_status: string }) =>
    invite.status !== "cancelled" && invite.spend_status === "unverified";
  const toConfirm = (invites ?? []).filter(needsConfirmation);

  const SPEND: Record<string, string> = { not_required: "No confirmation needed", unverified: "Waiting for you", confirmed: "Confirmed", rejected: "Not counted" };
  const STATUS: Record<string, string> = { sent: "Created — waiting for the vendor", accepted: "Accepted by the vendor", cancelled: "Cancelled" };
  const table = (list: typeof invites) => (
    <DataTable
      rows={list ?? []}
      rowKey={(i) => i.id}
      empty="No invites."
      columns={[
        { key: "vendor", label: "Vendor", width: "minmax(0,1.6fr)", primary: true, render: (i) => <>{i.company_name}<span className="block text-sm font-normal text-soft">{i.contact_email} · {i.category}</span></> },
        { key: "by", label: "Requested by", width: "minmax(0,1fr)", render: (i) => name(i.requested_by) },
        { key: "needed", label: "Needed by", width: "minmax(0,1fr)", render: (i) => <>{day(i.needed_by)}{i.urgent_justification && <span className="block text-sm text-[#9A5B00]">Urgent: {i.urgent_justification}</span>}</> },
        {
          key: "spend",
          label: "Spend / year",
          width: "minmax(0,1.1fr)",
          align: "right",
          render: (i) => (
            <>
              <span className="tabular-nums">{inr(Number(i.expected_annual_spend_inr))}</span>
              <span className="block text-sm text-soft">{i.status === "cancelled" && i.spend_status === "unverified" ? "No action needed" : SPEND[i.spend_status] ?? i.spend_status}</span>
              {needsConfirmation(i) && (
                <span className="mt-2 flex justify-end gap-2">
                  <form action={reviewSpendAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="confirm" value="1" /><Button size="sm" type="submit">Confirm</Button></form>
                  <form action={reviewSpendAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="confirm" value="0" /><Button size="sm" variant="outline" type="submit">Don’t count</Button></form>
                </span>
              )}
            </>
          ),
        },
        { key: "why", label: "Why", width: "minmax(0,1.5fr)", render: (i) => <span className="text-base text-ink/90">{i.reason}</span> },
        { key: "status", label: "Status", width: "minmax(0,1fr)", render: (i) => STATUS[i.status] ?? i.status },
      ]}
    />
  );

  return (
    <div className="grid gap-10">
      <PageTitle green="invites" sub="Every vendor an employee has invited. Large yearly spend counts towards priority only after you confirm it; confirming updates an open case’s priority at once.">
        Vendor
      </PageTitle>
      {typeof sp.error === "string" && <Banner tone="error">{sp.error}</Banner>}
      {toConfirm.length ? (
        <Panel id="pending-spend" className="scroll-mt-28" title="Spend waiting for your confirmation" count={`${toConfirm.length} to confirm`}>{table(toConfirm)}</Panel>
      ) : (
        <p id="pending-spend" className="scroll-mt-28 flex flex-wrap items-baseline gap-x-4 border-t border-dotted border-[#9A9A9A] pt-6"><span className="text-xl font-semibold text-ink">Spend waiting for your confirmation</span><span className="text-base text-ink/80">Nothing to confirm.</span></p>
      )}
      <Panel title="All invites" count={`${invites?.length ?? 0} ${invites?.length === 1 ? "invite" : "invites"}`}>{table(invites)}</Panel>
    </div>
  );
}
