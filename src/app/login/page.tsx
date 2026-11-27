import type { Metadata } from "next";
import { safeNextPath } from "@/lib/auth/roles";
import { LoginForms } from "./login-forms";

export const metadata: Metadata = { title: "Sign in · Happy Vendors" };

const ERRORS: Record<string, string> = {
  link_invalid: "That sign-in link is invalid or has expired. Please request a new one.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : null) ?? undefined;
  const error = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Sign in to Happy Vendors</h1>
      <p className="mt-1 text-muted-foreground">Vendor onboarding with AI document checks and human review.</p>
      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          ⚠ {error}
        </p>
      )}
      <div className="mt-8">
        <LoginForms next={next} />
      </div>
    </main>
  );
}
