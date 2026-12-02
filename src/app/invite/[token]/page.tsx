import { redirect } from "next/navigation";
import { demoSignIn } from "@/app/actions/auth";
import { DevOnly } from "@/components/hv/dev-mode";
import type { Metadata } from "next";
import { HeroArt } from "@/components/hv/hero-art";
import { getCurrentProfile } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { lookupInvite, ownsAcceptedInvite } from "@/lib/invites/service";
import { createAdminClient } from "@/lib/supabase/admin";
import { authBanner, Banner } from "@/components/auth/banners";
import { SLOT_CARD, SlotIcon } from "@/components/hv/brand";
import { AuthPage } from "@/components/hv/auth-page";
import { SupplierSignIn } from "@/components/hv/supplier-sign-in";
import { btn, PageTitle } from "@/components/hv/ui";
import { acceptInviteAction, signOutForInvite } from "./actions";

export const metadata: Metadata = { title: "You're invited · Happy Vendors" };

const fmt = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * Vendor invite landing. Shows who invited the company and for what — never the internal reason or
 * spend. A signed-in supplier accepts with one click; anyone else signs in by email link and comes
 * straight back here.
 */
export default async function InvitePage({ params, searchParams }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const db = createAdminClient();
  const [invite, me, settings] = await Promise.all([lookupInvite(db, token), getCurrentProfile(), getAppSettings()]);
  if (invite?.status === "used" && me?.role === "vendor" && await ownsAcceptedInvite(db, invite.id, me.id)) {
    redirect("/vendor/apply");
  }
  const here = `/invite/${token}`;
  const error = typeof sp.error === "string" ? sp.error : null;

  const banner = authBanner({ error: error ?? undefined }, "vendor", settings.session_policy.idle_timeout_minutes);

  return (
    <AuthPage logoHref="/" aside={<HeroArt src="/brand/robot-handoff.webp" width={899} height={1000} />}>
      <PageTitle green="invited" sub={invite ? <><span className="font-medium">{invite.requesterName}</span> invited <span className="font-medium">{invite.companyName}</span> to supply <span className="font-medium">{invite.category}</span>, needed by <span className="font-medium">{fmt(invite.neededBy)}</span>.</> : undefined}>
        You&apos;re
      </PageTitle>
      {!invite && <Banner tone="error">This invite link isn&apos;t valid. Check you copied the whole link, or ask the person who invited you for a new one.</Banner>}
      {invite && invite.status !== "valid" && (
        <Banner tone="warn">
          {invite.status === "used" ? "This invite has already been used. If that was you, sign in to continue your application." : invite.status === "cancelled" ? "This invite was cancelled." : "This invite has expired."} Ask {invite.requesterName} for a new one if you need it.
        </Banner>
      )}
      {error && !banner && invite?.status === "valid" && <Banner tone="error">{error}</Banner>}
      {invite && (
        <>
          <p className="text-base text-ink md:text-lg">Your application starts with your company name and contact email filled in. Keep these ready:</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {(["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate"] as const).map((s) => (
              <li key={s} className="flex items-center gap-4 rounded-full bg-lilac py-3 pr-5 pl-3">
                <SlotIcon slot={s} />
                <span className="grid">
                  <span className="text-base font-medium text-ink">{SLOT_CARD[s].title}</span>
                  <span className="text-sm text-ink">{SLOT_CARD[s].sub}</span>
                </span>
              </li>
            ))}
          </ul>
          {invite.status === "valid" && me?.role === "vendor" && (
            <form action={acceptInviteAction}>
              <input type="hidden" name="token" value={token} />
              <button type="submit" className={btn("dark", "lg", "h-14 min-w-64 text-lg")}>Start application</button>
            </form>
          )}
          {invite.status === "valid" && me && me.role !== "vendor" && (
            <div className="grid gap-3">
              <Banner tone="info">You&apos;re signed in as an employee. Open the invite in a private window to keep your employee session, or sign out here to continue as the supplier.</Banner>
              <form action={signOutForInvite.bind(null, token)}>
                <button type="submit" className={btn("outline", "lg")}>Sign out and continue</button>
              </form>
            </div>
          )}
          {(invite.status === "valid" || invite.status === "used") && !me && (
            <section aria-label="Sign in" className="rounded-[1.75rem] bg-lilac px-5 py-7 md:rounded-[2.25rem] md:px-10 md:py-10">
              <SupplierSignIn invite next={here} banner={banner} />
            </section>
          )}
        </>
      )}
      {(invite?.status === "valid" || invite?.status === "used") && !me && settings.demo_mode && (
        <DevOnly>
          <form action={demoSignIn} className="hv-gradient grid justify-items-start gap-3 rounded-2xl p-5">
            <input type="hidden" name="role" value="vendor" />
            <input type="hidden" name="account" value="vendor" />
            <input type="hidden" name="demo_invite" value={token} />
            <button type="submit" className={btn("dark", "md")}>Open with invite link as Vikram Vendor</button>
          </form>
        </DevOnly>
      )}
    </AuthPage>
  );
}
