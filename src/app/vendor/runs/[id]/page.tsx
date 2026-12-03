import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { SiteFooter } from "@/components/hv/brand";
import { linkText } from "@/components/hv/ui";
import { LiveRunView } from "@/components/review/live-run-view";
import { loadVendorRun } from "@/lib/vendor/run-history";
import { applicationNo } from "@/lib/vendor/status";

export const metadata: Metadata = { title: "Application run | Happy Vendors" };

export default async function VendorRunPage({ params, searchParams }: PageProps<"/vendor/runs/[id]">) {
  const { id } = await params;
  const { replay } = await searchParams;
  const profile = await requireRole(["vendor"], `/vendor/runs/${id}${replay === "1" ? "?replay=1" : ""}`);
  const snapshot = await loadVendorRun(id, profile.id);
  if (!snapshot) notFound();

  const { run, stages, application } = snapshot;
  return (
    <div className="grid gap-6">
      <div>
        <Link href="/vendor/runs" className={linkText}>Back to run history</Link>
        <h1 className="mt-3 text-3xl leading-tight font-semibold tracking-tight text-ink md:text-5xl">
          {application.submitted_name || application.vendors.legal_name || "Your application"}
        </h1>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-base text-soft md:text-lg">
          <span>{applicationNo(application.vendors.id)}</span>
          <span>Version {application.version}</span>
        </p>
      </div>
      <LiveRunView key={`${id}-${replay === "1"}`} runId={id} initialRun={run} initialStages={stages} initialFindings={[]} autoReplay={replay === "1"} vendorView />
      <SiteFooter />
    </div>
  );
}
