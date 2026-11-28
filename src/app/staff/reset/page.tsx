import type { Metadata } from "next";
import Link from "next/link";
import { lookupToken } from "@/lib/staff/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { Banner } from "@/components/auth/banners";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ResetForm } from "../password-forms";

export const metadata: Metadata = { title: "Reset password · Happy Vendors" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/staff/reset">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const t = token ? await lookupToken(createAdminClient(), "password_reset", token) : null;
  return (
    <main className="mx-auto grid w-full max-w-md content-start gap-6 px-4 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
      {(!t || t.status !== "valid") && (
        <Banner tone="warn">
          {!t ? "This reset link isn't valid." : t.status === "used" ? "This reset link has already been used." : "This reset link has expired (links last one hour)."}{" "}
          <Link href="/staff/forgot" className="underline">Request a new one</Link>.
        </Banner>
      )}
      {t?.status === "valid" && (
        <Card>
          <CardHeader>
            <CardTitle>New password for {t.email}</CardTitle>
          </CardHeader>
          <CardContent>
            <ResetForm token={token} email={t.email} />
            <p className="mt-3 text-xs text-muted-foreground">Setting a new password signs you out on every other device.</p>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
