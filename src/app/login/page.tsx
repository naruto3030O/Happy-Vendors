import { redirect } from "next/navigation";
import { signInPathFor } from "@/lib/auth/session-policy";
import { safeNextPath } from "@/lib/auth/roles";

/** Old sign-in URL: suppliers go to "/", staff areas to "/staff" (keeping next / error). */
export default async function LoginRedirect({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : null);
  const q = new URLSearchParams();
  if (next) q.set("next", next);
  if (typeof sp.error === "string") q.set("error", sp.error);
  const page = signInPathFor(next ?? "/");
  redirect(q.size ? `${page}?${q}` : page);
}
