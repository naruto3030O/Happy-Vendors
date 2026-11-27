import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-16">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Happy Vendors</h1>
      <p className="mt-4 text-lg text-muted-foreground">
        Submit your company details and documents once. We read them, check every field against the others,
        and tell you exactly what to fix if anything doesn’t line up.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/login" className={buttonVariants({ size: "lg" })}>Sign in or apply as a vendor</Link>
      </div>
    </main>
  );
}
