import type { Metadata } from "next";
import Link from "next/link";
import { safeNextPath } from "@/lib/auth/roles";
import { getAppSettings } from "@/lib/config/settings-cache";
import { authBanner, Banner } from "@/components/auth/banners";
import { DemoPanel } from "@/components/auth/demo-panel";
import { LinkErrorFromHash } from "@/components/auth/link-error-from-hash";
import { MagicLinkForm } from "@/components/auth/magic-link-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Become a supplier · Happy Vendors" };

/** Supplier landing page: email-link sign-in only. Staff use /staff (linked in the footer). */
export default async function Home({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const next = safeNextPath(str("next")) ?? undefined;
  const settings = await getAppSettings();
  const banner = authBanner({ signed_out: str("signed_out"), error: str("error") }, "vendor", settings.session_policy.idle_timeout_minutes);

  return (
    <div className="flex min-h-full flex-col">
      <main className="mx-auto grid w-full max-w-3xl flex-1 content-start gap-8 px-4 py-12">
        <LinkErrorFromHash />
        <div>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Become a Happy Vendors supplier</h1>
          <p className="mt-3 text-lg text-muted-foreground">
            Submit your company details and documents once. We read them, check every field against the others, and tell you
            exactly what to fix if anything doesn’t line up.
          </p>
        </div>
        {banner && <Banner tone={banner.tone}>{banner.text}</Banner>}
        <Card>
          <CardHeader>
            <CardTitle>Sign in or apply</CardTitle>
            <CardDescription>New or returning supplier? We’ll email you a one-time sign-in link. No password needed — your application is saved, so you can continue on any device.</CardDescription>
          </CardHeader>
          <CardContent>
            <MagicLinkForm next={next} />
          </CardContent>
        </Card>
        {settings.demo_mode && <DemoPanel roles={["vendor"]} next={next} />}
        <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-3">
          <li>① Fill in company, tax and bank details — or upload your GST certificate and cheque and we fill them in.</li>
          <li>② Automated checks usually take under a minute.</li>
          <li>③ If anything needs fixing, you’ll get an exact list — change only those items.</li>
        </ul>
      </main>
      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-3xl justify-between px-4 py-4 text-xs text-muted-foreground">
          <span>Happy Vendors</span>
          <Link href={next ? `/staff?next=${encodeURIComponent(next)}` : "/staff"} className="hover:underline">Staff sign-in</Link>
        </div>
      </footer>
    </div>
  );
}
