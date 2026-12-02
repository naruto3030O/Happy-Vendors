import type { Metadata } from "next";
import { lookupToken } from "@/lib/staff/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { Banner } from "@/components/auth/banners";
import { AuthPage } from "@/components/hv/auth-page";
import { PageTitle, TextLink } from "@/components/hv/ui";
import { AcceptInviteForm } from "../password-forms";

export const metadata: Metadata = { title: "Create your password · Happy Vendors" };

const ROLE_TEXT = { requester: "requester (you can invite the vendors your team needs)", reviewer: "reviewer", admin: "administrator" };

export default async function AcceptStaffInvite({ searchParams }: PageProps<"/staff/accept">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const t = token ? await lookupToken(createAdminClient(), "staff_invite", token) : null;
  return (
    <AuthPage>
      <PageTitle green="password" sub={t?.status === "valid" ? <>You&apos;ve been invited as a {ROLE_TEXT[t.role ?? "reviewer"]}. Your sign-in email is <strong className="font-medium">{t.email}</strong>.</> : "Welcome to Happy Vendors."}>
        Create your
      </PageTitle>
      {!t && <Banner tone="error">This invite link isn&apos;t valid. Check you copied the whole link, or ask your administrator for a new one.</Banner>}
      {t && t.status !== "valid" && (
        <Banner tone="warn">
          {t.status === "used" ? "This invite has already been used — sign in instead." : t.status === "cancelled" ? "This invite was cancelled." : "This invite has expired (invites last 48 hours)."} Ask your administrator to resend it if you need a new one.
        </Banner>
      )}
      {t?.status === "valid" && (
        <section aria-label="Create your password" className="rounded-[1.75rem] bg-lilac px-5 py-7 md:rounded-[2.25rem] md:px-10 md:py-10">
          <AcceptInviteForm token={token} email={t.email} fullName={t.fullName} />
        </section>
      )}
      <TextLink href="/staff" className="justify-self-start text-base md:text-lg">Go to staff sign-in</TextLink>
    </AuthPage>
  );
}
