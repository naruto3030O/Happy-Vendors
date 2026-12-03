import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { applicationNo, istDateTime, vendorRunOutcome } from "@/lib/vendor/status";
import { SiteFooter } from "@/components/hv/brand";
import { StatusText } from "@/components/hv/status-badge";
import { DataTable } from "@/components/hv/text";
import { linkText, Note, PageTitle } from "@/components/hv/ui";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export const metadata: Metadata = { title: "Run history | Happy Vendors" };

type VendorRun = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  decision: "approved" | "pending" | "rejected" | "needs_review" | null;
  created_at: string;
  submissions: {
    version: number;
    vendors: { id: string; legal_name: string | null; status: string };
  };
};

export default async function VendorRunHistory() {
  const profile = await requireRole(["vendor"], "/vendor/runs");
  const db = await createClient();
  const { data, error } = await db.from("runs")
    .select("id, status, decision, created_at, submissions!inner(version, vendors!inner(id, legal_name, status))")
    .eq("submissions.vendors.owner_profile_id", profile.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .overrideTypes<VendorRun[], { merge: false }>();
  const runs = data ?? [];

  return (
    <div className="grid gap-8 md:gap-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageTitle green="history" sub="Watch checks as they run or replay a completed run stage by stage.">Run</PageTitle>
        {runs.length > 0 && (
          <RealtimeRefresh channel="vendor-run-history" subs={[{ table: "runs" }, { table: "messages" }]}
            poll={runs.some((run) => run.status === "queued" || run.status === "running")} />
        )}
      </div>
      {error ? (
        <Note tone="warn" role="alert">We couldn&apos;t load your run history. Refresh the page to try again.</Note>
      ) : (
        <DataTable
          rows={runs}
          rowKey={(run) => run.id}
          empty={<>Your checks will appear here after you submit an application. <Link href="/vendor" className={linkText}>Go to My application</Link>.</>}
          columns={[
            { key: "application", label: "Application", primary: true, width: "minmax(0,1.6fr)", render: (run) => (
              <div className="grid gap-1 wrap-anywhere">
                <span>{run.submissions.vendors.legal_name ?? "Your application"}</span>
                <span className="text-sm font-normal text-soft">{applicationNo(run.submissions.vendors.id)}</span>
              </div>
            ) },
            { key: "version", label: "Version", width: "minmax(0,0.55fr)", render: (run) => run.submissions.version },
            { key: "started", label: "Run started (IST)", width: "minmax(0,1fr)", render: (run) => istDateTime(run.created_at) },
            { key: "outcome", label: "Checks outcome", width: "minmax(0,1.1fr)", render: vendorRunOutcome },
            { key: "current", label: "Application now", width: "minmax(0,1fr)", render: (run) => <StatusText status={run.submissions.vendors.status} /> },
            { key: "actions", label: "Actions", width: "minmax(0,0.95fr)", render: (run) => (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <Link href={`/vendor/runs/${run.id}`} className={linkText}>
                  {run.status === "queued" || run.status === "running" ? "Watch live" : "Open"}
                  <span className="sr-only"> {applicationNo(run.submissions.vendors.id)}, version {run.submissions.version}</span>
                </Link>
                {run.status === "completed" && (
                  <Link href={`/vendor/runs/${run.id}?replay=1`} className={linkText}>
                    Replay<span className="sr-only"> {applicationNo(run.submissions.vendors.id)}, version {run.submissions.version}</span>
                  </Link>
                )}
              </div>
            ) },
          ]}
        />
      )}
      <SiteFooter />
    </div>
  );
}
