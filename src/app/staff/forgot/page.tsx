import type { Metadata } from "next";
import { AuthPage } from "@/components/hv/auth-page";
import { PageTitle, TextLink } from "@/components/hv/ui";
import { ForgotForm } from "../password-forms";

export const metadata: Metadata = { title: "Forgot password · Happy Vendors" };
// Reads the admin's demo-mode setting (Dev Mode switch) per request, not once at build time.
export const dynamic = "force-dynamic";

export default function ForgotPasswordPage() {
  return (
    <AuthPage>
      <PageTitle green="password?" sub="For staff accounts (requesters, reviewers, admins). We’ll email you a one-time reset link. Suppliers don’t have passwords — they sign in with an email link on the supplier page.">
        Forgot your
      </PageTitle>
      <section aria-label="Get a reset link" className="rounded-[1.75rem] bg-lilac px-5 py-7 md:rounded-[2.25rem] md:px-10 md:py-10">
        <ForgotForm />
      </section>
      <TextLink href="/staff" className="justify-self-start text-base md:text-lg">Back to staff sign-in</TextLink>
    </AuthPage>
  );
}
