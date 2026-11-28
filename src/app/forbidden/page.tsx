import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { safeNextPath } from "@/lib/auth/roles";
import { signOut } from "@/app/actions/auth";

export default async function ForbiddenPage({ searchParams }: PageProps<"/forbidden">) {
  const sp = await searchParams;
  const home = safeNextPath(typeof sp.home === "string" ? sp.home : null);

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">You don’t have access to that page</h1>
      <p className="mt-2 text-muted-foreground">Your account’s role doesn’t include this area.</p>
      <div className="mt-6 flex justify-center gap-3">
        {home && <Link href={home} className={buttonVariants()}>Go to your area</Link>}
        <form action={signOut}><button type="submit" className={buttonVariants({ variant: "outline" })}>Sign in as someone else</button></form>
      </div>
    </main>
  );
}
