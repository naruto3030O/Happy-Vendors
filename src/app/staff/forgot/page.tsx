import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ForgotForm } from "../password-forms";

export const metadata: Metadata = { title: "Forgot password · Happy Vendors" };

export default function ForgotPasswordPage() {
  return (
    <main className="mx-auto grid w-full max-w-md content-start gap-6 px-4 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Forgot your password?</h1>
      <Card>
        <CardHeader>
          <CardTitle>Get a reset link</CardTitle>
          <CardDescription>For staff accounts (requesters, reviewers, admins). Suppliers don&apos;t have passwords — they sign in with an email link on the supplier page.</CardDescription>
        </CardHeader>
        <CardContent>
          <ForgotForm />
        </CardContent>
      </Card>
      <Link href="/staff" className="text-sm underline">Back to staff sign-in</Link>
    </main>
  );
}
