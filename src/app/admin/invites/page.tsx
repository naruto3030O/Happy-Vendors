import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { Banner } from "@/components/auth/banners";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/dashboard/widgets";
import { reviewSpendAction } from "../actions";
import { PageTitle } from "@/components/hv/ui";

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
  const toConfirm = (invites ?? []).filter((i) => i.spend_status === "unverified");

  const table = (list: typeof invites) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-sm">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-medium">Vendor</th>
            <th className="py-1 pr-2 font-medium">Requested by</th>
            <th className="py-1 pr-2 font-medium">Needed by</th>
            <th className="py-1 pr-2 font-medium">Spend / year</th>
            <th className="py-1 pr-2 font-medium">Why</th>
            <th className="py-1 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {(list ?? []).map((i) => (
            <tr key={i.id} className="border-t align-top">
              <td className="py-2 pr-2"><span className="font-medium">{i.company_name}</span><span className="block text-xs text-muted-foreground">{i.contact_email} · {i.category}</span></td>
              <td className="py-2 pr-2">{name(i.requested_by)}</td>
              <td className="py-2 pr-2">{i.needed_by}{i.urgent_justification && <span className="block text-xs text-[#9A5B00]">urgent: {i.urgent_justification}</span>}</td>
              <td className="py-2 pr-2">
                {inr(Number(i.expected_annual_spend_inr))}
                <span className="block text-xs text-muted-foreground">{i.spend_status.replace("_", " ")}</span>
                {i.spend_status === "unverified" && (
                  <div className="mt-1 flex gap-1">
                    <form action={reviewSpendAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="confirm" value="1" /><Button size="sm" variant="outline" type="submit">Confirm</Button></form>
                    <form action={reviewSpendAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="confirm" value="0" /><Button size="sm" variant="ghost" type="submit">Reject</Button></form>
                  </div>
                )}
              </td>
              <td className="max-w-xs py-2 pr-2 text-xs">{i.reason}</td>
              <td className="py-2 capitalize">{i.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="grid gap-6">
      <div>
        <PageTitle green="invites">Vendor</PageTitle>
        <p className="text-sm text-muted-foreground">Spend above the admin threshold earns priority points only after you confirm it. Confirming updates an open case&apos;s priority at once.</p>
      </div>
      {typeof sp.error === "string" && <Banner tone="error">{sp.error}</Banner>}
      <Panel title={`Spend waiting for confirmation (${toConfirm.length})`}>{toConfirm.length ? table(toConfirm) : <p className="text-sm text-muted-foreground">Nothing to confirm.</p>}</Panel>
      <Panel title={`All invites (${invites?.length ?? 0})`}>{table(invites)}</Panel>
    </div>
  );
}
