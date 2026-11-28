import type { Metadata } from "next";
import Link from "next/link";
import { lookupToken } from "@/lib/staff/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { Banner } from "@/components/auth/banners";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AcceptInviteForm } from "../password-forms";

export const metadata: Metadata = { title: "Create your password · Happy Vendors" };
const ROLE_TEXT = { requester: "requester (you can invite the vendors your team needs)", reviewer: "reviewer", admin: "administrator" };

export default async function AcceptStaffInvite({ searchParams }: PageProps<"/staff/accept">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const t = token ? await lookupToken(createAdminClient(), "staff_invite", token) : null;
  return (
    <main className="mx-auto grid w-full max-w-md content-start gap-6 px-4 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Welcome to Happy Vendors</h1>
      {!t && <Banner tone="error">This invite link isn&apos;t valid. Check you copied the whole link, or ask your administrator for a new one.</Banner>}
      {t && t.status !== "valid" && (
        <Banner tone="warn">
          {t.status === "used" ? "This invite has already been used — sign in instead." : t.status === "cancelled" ? "This invite was cancelled." : "This invite has expired (invites last 48 hours)."} Ask your administrator to resend it if you need a new one.
        </Banner>
      )}
      {t?.status === "valid" && (
        <Card>
          <CardHeader>
            <CardTitle>Create your password</CardTitle>
            <CardDescription>
              You&apos;ve been invited as a {ROLE_TEXT[t.role ?? "reviewer"]}. Your sign-in email is <strong>{t.email}</strong>.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AcceptInviteForm token={token} email={t.email} fullName={t.fullName} />
          </CardContent>
        </Card>
      )}
      <Link href="/staff" className="text-sm underline">Go to staff sign-in</Link>
    </main>
  );
}
