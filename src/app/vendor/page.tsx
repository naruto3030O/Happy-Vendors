import Image from "next/image";
import Link from "next/link";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { isDemoVendor } from "@/lib/vendor/demo";
import { applicationNo, istDate } from "@/lib/vendor/status";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { SiteFooter } from "@/components/hv/brand";
import { HowItWorks, KeepTheseReady } from "@/components/hv/info-sections";
import { StatusText } from "@/components/hv/status-badge";
import { btn, linkText } from "@/components/hv/ui";
import { DemoApplicationActions } from "./new-test-application";

/**
 * "My application": the empty state (nothing started yet) or the list of this supplier's
 * applications. Read with the vendor's own session, so RLS limits it to their rows.
 */
export default async function VendorHome() {
  const profile = await getCurrentProfile();
  const supabase = await createClient();
  const { data: vendors } = await supabase.from("vendors").select("id, legal_name, status, created_at, contact_name").order("created_at", { ascending: false });
  // The person's first name: their account name, else the contact name from their application
  // (also a draft's), else none — "Welcome!", never "Welcome, there!".
  const { data: draftSub } = vendors?.length
    ? await supabase.from("submissions").select("contact:form_data->>contact_name").eq("vendor_id", vendors[0].id).order("version", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const first = (n: string | null | undefined) => (n ?? "").replace(/\(.*\)/, "").trim().split(/\s+/)[0] ?? "";
  const firstName = first(profile?.fullName) || first(vendors?.find((v) => v.contact_name)?.contact_name) || first((draftSub as { contact?: string | null } | null)?.contact);
  const demoVendor = await isDemoVendor(profile?.email ?? null);

  if (!vendors?.length) {
    return (
      <div className="grid gap-16 md:gap-20">
        <section className="grid items-center gap-8 md:grid-cols-[1fr_1.3fr] md:gap-16">
          <div className="grid justify-items-center gap-4 text-center">
            <Image src="/brand/empty-box.webp" alt="" width={260} height={270} priority className="h-auto w-[12.5rem] md:w-[16.25rem]" />
            <p className="text-lg text-ink md:text-2xl">No applications submitted</p>
          </div>
          <div>
            <h1 className="text-[2.125rem] leading-tight font-semibold tracking-tight text-ink sm:text-5xl lg:text-[3.5rem]">
              {firstName ? `Welcome, ${firstName}!` : "Welcome!"} Let’s get you <span className="text-brand">verified</span>
            </h1>
            <p className="mt-6 max-w-[52.5rem] text-base text-ink md:text-xl">It takes about 10 minutes. Your progress saves automatically, so you can finish on any device.</p>
            <div className="mt-8 flex flex-wrap items-center gap-5">
              <Link href="/vendor/apply" className={btn("dark", "md", "px-9 text-lg md:text-xl")}>
                Start application <ArrowRight aria-hidden className="size-6" strokeWidth={1.5} />
              </Link>
              <Secure />
            </div>
          </div>
        </section>
        <hr className="border-[#E6E6E6]" />
        <KeepTheseReady />
        <hr className="border-[#E6E6E6]" />
        <HowItWorks />
        <SiteFooter />
      </div>
    );
  }

  // The latest submitted version of each application (drafts have none yet).
  const { data: subs } = await supabase.from("submissions").select("vendor_id, version, submitted_at").in("vendor_id", vendors.map((v) => v.id)).not("submitted_at", "is", null).order("version", { ascending: false });
  const latest = new Map<string, { version: number; submitted_at: string }>();
  for (const s of subs ?? []) if (!latest.has(s.vendor_id)) latest.set(s.vendor_id, s as { version: number; submitted_at: string });
  const draft = vendors.find((v) => v.status === "draft");

  const action = (v: (typeof vendors)[number]) =>
    v.status === "draft" ? { href: "/vendor/apply", label: "Continue" } : v.status === "pending" ? { href: "/vendor/fix", label: "Fix now" } : { href: "/vendor/application", label: "View" };

  return (
    <div className="grid gap-10 md:gap-14">
      <div className="flex flex-wrap items-end gap-4">
        <h1 className="text-[2.125rem] leading-tight font-semibold tracking-tight text-ink sm:text-5xl lg:text-[3.5rem]">
          {firstName ? (
            <>
              Welcome, <span className="text-brand">{firstName}</span>
            </>
          ) : (
            <span className="text-brand">Welcome!</span>
          )}
        </h1>
        <div className="ml-auto">
          {/* Suppliers hear only their own runs and messages (RLS). */}
          <RealtimeRefresh channel="vendor-home" subs={[{ table: "runs" }, { table: "messages" }]} poll={vendors.some((v) => v.status === "processing")} />
        </div>
      </div>

      <section aria-labelledby="apps-h" className="grid gap-5">
        <div className="grid gap-2">
          <h2 id="apps-h" className="text-2xl font-semibold text-ink md:text-[1.875rem]">Your applications</h2>
          <p className="text-base text-ink md:text-lg">Each row shows the application’s current status and what to do next.</p>
        </div>
        {/* Wide screens: a table. Phones: one block per application. */}
        <table className="hidden w-full border-separate border-spacing-x-0 border-spacing-y-2.5 text-left md:table">
          <thead>
            <tr className="text-xl font-medium text-ink lg:text-2xl">
              <th scope="col" className="px-6 pb-2 font-medium lg:px-12">S.No</th>
              <th scope="col" className="px-4 pb-2 font-medium">Application No</th>
              <th scope="col" className="px-4 pb-2 font-medium">Company</th>
              <th scope="col" className="px-4 pb-2 font-medium">Submitted on</th>
              <th scope="col" className="px-4 pb-2 font-medium">Status</th>
              <th scope="col" className="px-4 pb-2 font-medium"><span className="sr-only">Action</span></th>
            </tr>
          </thead>
          <tbody className="text-lg text-ink/90 lg:text-xl">
            {vendors.map((v, n) => {
              const s = latest.get(v.id);
              const a = action(v);
              return (
                <tr key={v.id} className="bg-lilac [&>td]:py-6 [&>td:first-child]:rounded-l-3xl [&>td:last-child]:rounded-r-3xl">
                  <td className="px-6 lg:px-12">{n + 1}</td>
                  <td className="px-4 font-mono tracking-wide">{applicationNo(v.id)}</td>
                  <td className="max-w-[21.25rem] px-4">{v.legal_name || <span className="text-soft">Not filled in yet</span>}</td>
                  <td className="px-4">{s ? <>{istDate(s.submitted_at)}{s.version > 1 ? <span className="block text-sm text-soft">Version {s.version}</span> : null}</> : <span className="text-soft">—</span>}</td>
                  <td className="px-4"><StatusText status={v.status} /></td>
                  <td className="px-4 pr-8 text-right">
                    <Link href={a.href} className={linkText}>{a.label}<span className="sr-only"> application {applicationNo(v.id)}</span></Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <ul className="grid gap-4 md:hidden">
          {vendors.map((v) => {
            const s = latest.get(v.id);
            const a = action(v);
            return (
              <li key={v.id} className="grid gap-2 rounded-3xl bg-lilac p-5 text-base">
                <p className="font-mono text-sm tracking-wide text-soft">{applicationNo(v.id)}</p>
                <p className="text-lg font-medium text-ink">{v.legal_name || "Not filled in yet"}</p>
                <StatusText status={v.status} />
                <p className="text-soft">{s ? `Submitted ${istDate(s.submitted_at)}` : "Not submitted yet"}</p>
                <Link href={a.href} className={`${linkText} justify-self-start`}>{a.label}</Link>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex flex-wrap items-center gap-5">
        {draft ? (
          <Link href="/vendor/apply" className={btn("dark", "md", "px-9 text-lg md:text-xl")}>
            Continue application <ArrowRight aria-hidden className="size-6" strokeWidth={1.5} />
          </Link>
        ) : null}
        {demoVendor && <DemoApplicationActions count={vendors.length} canStartNew={!draft} />}
        <Secure />
      </div>
      <SiteFooter />
    </div>
  );
}

function Secure() {
  return (
    <span className="inline-flex items-center gap-2 text-base text-ink md:text-lg">
      <LockKeyhole aria-hidden className="size-6 text-brand" strokeWidth={1.75} /> encrypted &amp; secure
    </span>
  );
}
