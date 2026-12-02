import type { Metadata } from "next";
import { lookupToken } from "@/lib/staff/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { Banner } from "@/components/auth/banners";
import { AuthPage } from "@/components/hv/auth-page";
import { PageTitle, TextLink } from "@/components/hv/ui";
import { ResetForm } from "../password-forms";

export const metadata: Metadata = { title: "Reset password · Happy Vendors" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/staff/reset">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const t = token ? await lookupToken(createAdminClient(), "password_reset", token) : null;
  return (
    <AuthPage>
      <PageTitle green="password" sub={t?.status === "valid" ? <>New password for <strong className="font-medium">{t.email}</strong>. Setting it signs you out on every other device.</> : undefined}>
        Reset your
      </PageTitle>
      {(!t || t.status !== "valid") && (
        <Banner tone="warn">
          {!t ? "This reset link isn't valid." : t.status === "used" ? "This reset link has already been used." : "This reset link has expired (links last one hour)."}{" "}
          <TextLink href="/staff/forgot">Request a new one</TextLink>
        </Banner>
      )}
      {t?.status === "valid" && (
        <section aria-label="New password" className="rounded-[1.75rem] bg-lilac px-5 py-7 md:rounded-[2.25rem] md:px-10 md:py-10">
          <ResetForm token={token} email={t.email} />
        </section>
      )}
    </AuthPage>
  );
}
