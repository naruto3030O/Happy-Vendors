import type { Metadata } from "next";
import { getCurrentProfile } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { lookupInvite } from "@/lib/invites/service";
import { createAdminClient } from "@/lib/supabase/admin";
import { Banner } from "@/components/auth/banners";
import { DemoPanel } from "@/components/auth/demo-panel";
import { MagicLinkForm } from "@/components/auth/magic-link-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { acceptInviteAction } from "./actions";

export const metadata: Metadata = { title: "You're invited · Happy Vendors" };

const fmt = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * Vendor invite landing (Phase 7.5). Shows who invited the company and for what — never the internal
 * reason or spend. A signed-in supplier accepts with one click; anyone else signs in by email link
 * and comes straight back here.
 */
export default async function InvitePage({ params, searchParams }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const [invite, me, settings] = await Promise.all([lookupInvite(createAdminClient(), token), getCurrentProfile(), getAppSettings()]);
  const here = `/invite/${token}`;
  const error = typeof sp.error === "string" ? sp.error : null;

  return (
    <main className="mx-auto grid w-full max-w-2xl content-start gap-6 px-4 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">You&apos;re invited to become a Happy Vendors supplier</h1>
      {!invite && <Banner tone="error">This invite link isn&apos;t valid. Check you copied the whole link, or ask the person who invited you for a new one.</Banner>}
      {invite && invite.status !== "valid" && (
        <Banner tone="warn">
          {invite.status === "used" ? "This invite has already been used. If that was you, sign in to continue your application." : invite.status === "cancelled" ? "This invite was cancelled." : "This invite has expired."} Ask {invite.requesterName} for a new one if you need it.
        </Banner>
      )}
      {error && <Banner tone="error">{error}</Banner>}
      {invite && (
        <Card>
          <CardHeader>
            <CardTitle>{invite.companyName}</CardTitle>
            <CardDescription>
              {invite.requesterName} invited you to supply <strong>{invite.category}</strong>, needed by <strong>{fmt(invite.neededBy)}</strong>. Your application starts with your company name and contact
              email filled in. You&apos;ll need your GST certificate, PAN card, a cancelled cheque and (for companies) your certificate of incorporation. An Udyam (MSME) certificate is optional.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {invite.status === "valid" && me?.role === "vendor" && (
              <form action={acceptInviteAction}>
                <input type="hidden" name="token" value={token} />
                <Button type="submit">Start my application</Button>
              </form>
            )}
            {invite.status === "valid" && me && me.role !== "vendor" && (
              <p className="text-sm text-muted-foreground">You&apos;re signed in as staff. Open this link in a private window, or sign out, to accept it as the supplier.</p>
            )}
            {invite.status === "valid" && !me && (
              <>
                <p className="text-sm">Sign in with your work email — we&apos;ll email you a one-time link and bring you back here.</p>
                <MagicLinkForm next={here} />
              </>
            )}
          </CardContent>
        </Card>
      )}
      {invite?.status === "valid" && !me && settings.demo_mode && <DemoPanel roles={["vendor"]} next={here} />}
    </main>
  );
}
