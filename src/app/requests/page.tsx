import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { istToday } from "@/lib/time";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { loadActiveRules } from "@/lib/config/active";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { Banner } from "@/components/auth/banners";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/dashboard/widgets";
import { cancelInviteAction, resendInviteAction } from "./actions";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "My vendor requests · Happy Vendors" };

type Row = { id: string; company_name: string; contact_email: string; needed_by: string; category: string; status: string; spend_status: string; expires_at: string; created_at: string; vendor_status: string | null; urgent_justification: string | null };

function progress(r: Row): { text: string; tone: string } {
  if (r.status === "cancelled") return { text: "Cancelled", tone: "text-muted-foreground" };
  if (r.status === "sent") return new Date(r.expires_at) < new Date() ? { text: "Link expired — resend it", tone: "text-amber-700" } : { text: "Invite sent — waiting for the vendor", tone: "" };
  const v: Record<string, { text: string; tone: string }> = {
    draft: { text: "Vendor is filling in the application", tone: "" },
    processing: { text: "Automated checks running", tone: "" },
    needs_review: { text: "With a reviewer", tone: "" },
    pending: { text: "Waiting for the vendor to fix something", tone: "text-amber-700" },
    approved: { text: "✔ Approved — ready to use", tone: "text-emerald-700 dark:text-emerald-400" },
    rejected: { text: "Not approved", tone: "text-destructive" },
  };
  return v[r.vendor_status ?? "draft"] ?? { text: "In progress", tone: "" };
}

/**
 * Requester area (Phase 7.5): invite a vendor and follow your own invites. Requesters see only their
 * invites and the vendor's overall status (RLS view my_vendor_invites) — no findings, documents or
 * bank details. Admins see their own invites here and every invite under Admin → Vendor invites.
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
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">My vendor requests</h1>
        <p className="text-sm text-muted-foreground">Invite a vendor your team needs and follow where their application is. Reviewers check every vendor the same way; you can&apos;t review or approve a vendor you invited.</p>
      </div>
      {str("error") && <Banner tone="error">{str("error")}</Banner>}
      {str("resent") && <Banner tone="info">A fresh invite link was sent; the old one no longer works.</Banner>}
      {str("demo_link") && (
        <div className="rounded-md border border-dashed border-amber-600/60 bg-amber-500/5 p-2 text-sm">
          <p>Demo mode — new invite link:</p>
          <Input readOnly value={str("demo_link")} aria-label="New vendor invite link" />
        </div>
      )}
      <Panel title="Invite a vendor">
        <InviteForm urgentWithinDays={inv.urgent_within_days} spendThreshold={inv.spend_confirm_above_inr} today={today} />
      </Panel>
      <Panel title={`My invites (${list.length})`}>
        {!list.length ? (
          <p className="text-sm text-muted-foreground">No invites yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 font-medium">Vendor</th>
                  <th className="py-1 pr-2 font-medium">Needed by</th>
                  <th className="py-1 pr-2 font-medium">Category</th>
                  <th className="py-1 pr-2 font-medium">Status</th>
                  <th className="py-1 font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => {
                  const p = progress(r);
                  return (
                    <tr key={r.id} className="border-t align-top">
                      <td className="py-2 pr-2">
                        <span className="font-medium">{r.company_name}</span>
                        <span className="block text-xs text-muted-foreground">{r.contact_email}</span>
                      </td>
                      <td className="py-2 pr-2">
                        {r.needed_by}
                        {r.urgent_justification && <span className="block text-xs text-amber-700">urgent</span>}
                      </td>
                      <td className="py-2 pr-2">
                        {r.category}
                        {r.spend_status === "unverified" && <span className="block text-xs text-amber-700">spend awaiting admin</span>}
                      </td>
                      <td className={`py-2 pr-2 ${p.tone}`}>{p.text}</td>
                      <td className="py-2">
                        {r.status === "sent" && (
                          <div className="flex gap-2">
                            <form action={resendInviteAction}><input type="hidden" name="id" value={r.id} /><Button type="submit" size="sm" variant="outline">Resend</Button></form>
                            <form action={cancelInviteAction}><input type="hidden" name="id" value={r.id} /><Button type="submit" size="sm" variant="ghost">Cancel</Button></form>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
