import type { Metadata } from "next";
import Link from "next/link";
import { safeNextPath } from "@/lib/auth/roles";
import { getAppSettings } from "@/lib/config/settings-cache";
import { authBanner, Banner } from "@/components/auth/banners";
import { DemoPanel } from "@/components/auth/demo-panel";
import { StaffForm } from "@/components/auth/staff-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Staff sign-in · Happy Vendors" };

/** Reviewers and admins: email + password. Vendor accounts are refused server-side. */
export default async function StaffSignIn({ searchParams }: PageProps<"/staff">) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const next = safeNextPath(str("next")) ?? undefined;
  const settings = await getAppSettings();
  const banner = authBanner({ signed_out: str("signed_out"), error: str("error") }, "staff", settings.session_policy.idle_timeout_minutes);

  return (
    <main className="mx-auto grid w-full max-w-md content-start gap-6 px-4 py-12">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Staff sign-in</h1>
        <p className="mt-1 text-sm text-muted-foreground">For Happy Vendors employees: requesters, reviewers and administrators. Accounts are created by invitation from an administrator.</p>
      </div>
      {banner && <Banner tone={banner.tone}>{banner.text}</Banner>}
      <Card>
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
          <CardDescription>Use your work email and password.</CardDescription>
        </CardHeader>
        <CardContent>
          <StaffForm next={next} />
        </CardContent>
      </Card>
      {settings.demo_mode && <DemoPanel roles={["requester", "reviewer", "admin"]} next={next} />}
      <p className="text-sm text-muted-foreground">
        Applying to become a supplier? <Link href="/" className="underline">Use the supplier sign-in</Link>.
      </p>
    </main>
  );
}
