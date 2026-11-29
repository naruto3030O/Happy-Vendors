import type { Metadata } from "next";
import { safeNextPath } from "@/lib/auth/roles";
import { getAppSettings } from "@/lib/config/settings-cache";
import { authBanner, Banner } from "@/components/auth/banners";
import { StaffForm } from "@/components/auth/staff-form";
import { AuthPage } from "@/components/hv/auth-page";
import { DemoAccounts } from "@/components/hv/demo-accounts";
import Image from "next/image";
import { PageTitle, TextLink } from "@/components/hv/ui";

export const metadata: Metadata = { title: "Staff sign-in · Happy Vendors" };

/** Requesters, reviewers and admins: email + password. Vendor accounts are refused server-side. */
export default async function StaffSignIn({ searchParams }: PageProps<"/staff">) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const next = safeNextPath(str("next")) ?? undefined;
  const settings = await getAppSettings();
  const banner = authBanner({ signed_out: str("signed_out"), error: str("error") }, "staff", settings.session_policy.idle_timeout_minutes);

  return (
    <AuthPage aside={<Image src="/brand/staff-desk.webp" alt="" width={968} height={1000} priority className="h-auto w-full max-w-[600px]" />}>
      <PageTitle green="sign in" sub="For Happy Vendors employees: requesters, reviewers and administrators. Accounts are created by invitation from an administrator.">
        Staff
      </PageTitle>
      {banner && <Banner tone={banner.tone}>{banner.text}</Banner>}
      <section aria-label="Sign in" className="rounded-[28px] bg-lilac px-5 py-7 md:rounded-[36px] md:px-10 md:py-10">
        <StaffForm next={next} />
      </section>
      <p className="text-base text-ink md:text-lg">
        Applying to become a supplier? <TextLink href="/">Use the supplier sign-in</TextLink>
      </p>
      {settings.demo_mode && (
        <DemoAccounts
          title="Demo staff accounts"
          next={next}
          options={[
            { value: "requester", label: "Rohan Requester — invites vendors" },
            { value: "reviewer", label: "Priya Reviewer — reviews applications" },
            { value: "admin", label: "Asha Admin — rules, users, dashboard" },
          ]}
        />
      )}
    </AuthPage>
  );
}
