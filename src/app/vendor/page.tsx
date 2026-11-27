import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RealtimeRefresh } from "@/components/realtime-refresh";

const STATUS_TEXT: Record<string, string> = {
  draft: "Draft — not submitted yet",
  processing: "Checking your documents…",
  needs_review: "Under review by our team",
  pending: "Action needed — please fix the items below",
  approved: "Approved",
  rejected: "Not approved",
};

export default async function VendorHome({ searchParams }: PageProps<"/vendor">) {
  const sp = await searchParams;
  const profile = await getCurrentProfile();
  const supabase = await createClient();

  // RLS: a vendor only ever gets back their own rows.
  const { data: vendor } = await supabase
    .from("vendors")
    .select("id, legal_name, status")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data: messages } = vendor
    ? await supabase.from("messages").select("id, subject, body, items, sent_at").eq("vendor_id", vendor.id).eq("channel", "portal").order("sent_at", { ascending: false }).limit(5)
    : { data: [] };

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome{profile?.fullName ? `, ${profile.fullName}` : ""}</h1>
          <p className="text-muted-foreground">Vendor portal</p>
        </div>
        {/* Realtime on `runs`: RLS means this vendor only ever hears about their own runs
            (never stage-level or finding events, which are staff-only). */}
        {vendor && (
          <div className="ml-auto">
            <RealtimeRefresh channel="vendor-home" subs={[{ table: "runs" }]} />
          </div>
        )}
      </div>
      {sp.submitted && (
        <p role="status" className="rounded border border-emerald-600/40 bg-emerald-600/10 p-3 text-sm">
          ✓ Submitted. Automated checks usually take under a minute — this page updates by itself.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Your application</CardTitle>
          <CardDescription>
            {vendor ? (
              <>
                {vendor.legal_name} · <strong>{STATUS_TEXT[vendor.status] ?? vendor.status}</strong>
              </>
            ) : (
              "You haven’t started an application yet."
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          {(!vendor || ["draft", "pending"].includes(vendor.status)) && (
            <Link href="/vendor/apply" className="underline">
              {vendor?.status === "pending" ? "Update and resubmit" : "Start your application"}
            </Link>
          )}
        </CardContent>
      </Card>

      {!!messages?.length && (
        <Card>
          <CardHeader>
            <CardTitle>Messages</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm">
            {messages.map((m) => (
              <div key={m.id} className="grid gap-1 border-b pb-3 last:border-0">
                <p className="font-medium">{m.subject}</p>
                <p className="whitespace-pre-line text-muted-foreground">{m.body}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
