import type { Metadata } from "next";
import Link from "next/link";
import { safeNextPath } from "@/lib/auth/roles";
import { signOut } from "@/app/actions/auth";
import { AuthPage } from "@/components/hv/auth-page";
import { HeroArt } from "@/components/hv/hero-art";
import { btn, PageTitle } from "@/components/hv/ui";

export const metadata: Metadata = { title: "No access · Happy Vendors" };

/** Signed in, but this area belongs to another role (the proxy sends people here). */
export default async function ForbiddenPage({ searchParams }: PageProps<"/forbidden">) {
  const sp = await searchParams;
  const home = safeNextPath(typeof sp.home === "string" ? sp.home : null);

  return (
    <AuthPage logoHref={home ?? "/"} aside={<HeroArt src="/brand/robot-checklist.webp" width={975} height={1000} />}>
      <PageTitle green="that page" sub="Your account’s role doesn’t include this area. Go back to your own area, or sign in with a different account.">
        You don’t have access to
      </PageTitle>
      <div className="flex flex-wrap gap-4">
        {home && <Link href={home} className={btn("dark", "lg", "h-14 text-lg")}>Go to your area</Link>}
        <form action={signOut}>
          <button type="submit" className={btn("outline", "lg", "h-14 text-lg")}>Sign in as someone else</button>
        </form>
      </div>
    </AuthPage>
  );
}
