import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isRole, requiredRolesFor, ROLE_HOME, safeNextPath, type Role } from "@/lib/auth/roles";
import {
  BROWSER_SESSION_COOKIE,
  cookieOptions,
  jwtPayload,
  SEEN_COOKIE,
  sessionVerdict,
  shouldTouch,
  signedInWithPassword,
  signInPathFor,
  signInPathForRole,
  SIGNED_OUT_HEADER,
  type SignedOutReason,
} from "@/lib/auth/session-policy";
import { getAppSettings } from "@/lib/config/settings-cache";

/**
 * Next.js 16 "proxy" (formerly middleware). On every request:
 *  1. Refresh the Supabase session cookie.
 *  2. Apply the admin's session policy (idle timeout, re-login every browser session) and refuse
 *     vendor sessions created with a password (vendors sign in by email link only).
 *  3. Optimistic role routing: "/" (suppliers) and "/staff" are the sign-in pages; /vendor, /reviewer
 *     and /admin are role areas. Pages re-check with requireRole(), and RLS is the final authority.
 */
const SIGN_IN_PAGES = new Set(["/", "/staff", "/login"]);

export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.next(); // not configured yet; pages show the error

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  // Validates the JWT with Supabase Auth and refreshes it if needed.
  const { data: { user } } = await supabase.auth.getUser();
  const { pathname, search } = request.nextUrl;
  const required = requiredRolesFor(pathname);
  const isSignInPage = SIGN_IN_PAGES.has(pathname);
  const isBackground = request.method !== "GET" || pathname.startsWith("/api/"); // server actions, API calls

  if (!user) {
    // Server actions and API calls never get an HTML redirect: the browser can't follow one for a
    // form action ("An unexpected response was received from the server" — B1, signing out with an
    // already-ended session). The action itself decides (signOut just finishes; requireRole()
    // redirects to sign-in through the action's own redirect).
    if (!required || isBackground) return response;
    return redirectWithCookies(signInUrl(request, signInPathFor(pathname), { next: pathname + search }), response);
  }

  const { data: profile } = await supabase.from("profiles").select("role, status").eq("id", user.id).single();
  // Deactivated accounts are signed out on their next request (their sessions are also revoked server-side).
  const role: Role | null = isRole(profile?.role) && profile.status !== "deactivated" ? profile.role : null;

  // ── session policy
  let reason: SignedOutReason | null = null;
  if (!role) reason = "no_access";
  else {
    const { data: { session } } = await supabase.auth.getSession(); // same token getUser() just validated
    if (role === "vendor" && signedInWithPassword(jwtPayload(session?.access_token))) reason = "password_not_allowed";
    else {
      const { session_policy: p } = await getAppSettings();
      const seenRaw = request.cookies.get(SEEN_COOKIE)?.value;
      const verdict = sessionVerdict({
        now: Date.now(),
        seenAt: seenRaw ? Number(seenRaw) : null,
        browserSession: request.cookies.has(BROWSER_SESSION_COOKIE),
        idleTimeoutMinutes: p.idle_timeout_minutes,
        requireReloginEverySession: p.require_relogin_every_session,
      });
      if (verdict !== "ok") reason = verdict;
    }
  }

  if (reason) {
    await supabase.auth.signOut();
    response.cookies.delete(SEEN_COOKIE);
    response.cookies.delete(BROWSER_SESSION_COOKIE);
    if (isBackground) {
      // Let a server action / API call reach requireRole(), which redirects with this reason.
      const headers = new Headers(request.headers);
      headers.set(SIGNED_OUT_HEADER, reason);
      const next = NextResponse.next({ request: { headers } });
      response.cookies.getAll().forEach((c) => next.cookies.set(c));
      return next;
    }
    const to = signInUrl(request, role ? signInPathForRole(role) : signInPathFor(pathname), {
      signed_out: reason,
      // After an idle/expired/relogin sign-out, come back to the same page (the draft is saved).
      next: ["expired", "relogin", "idle"].includes(reason) && required ? pathname + search : undefined,
    });
    return redirectWithCookies(to, response);
  }

  const seenRaw = request.cookies.get(SEEN_COOKIE)?.value;
  if (shouldTouch(Date.now(), seenRaw ? Number(seenRaw) : null)) {
    response.cookies.set(SEEN_COOKIE, String(Date.now()), cookieOptions(60 * 60 * 24 * 30));
  }

  // ── routing
  if (isSignInPage) {
    // Already signed in: go to your own area (or the safe `next` page if it's yours).
    const next = safeNextPath(request.nextUrl.searchParams.get("next"));
    const nextRoles = next ? requiredRolesFor(next) : null;
    const home = request.nextUrl.clone();
    home.pathname = next && (!nextRoles || nextRoles.includes(role!)) ? next.split("?")[0] : ROLE_HOME[role!];
    home.search = next && (!nextRoles || nextRoles.includes(role!)) && next.includes("?") ? next.slice(next.indexOf("?")) : "";
    return redirectWithCookies(home, response);
  }

  if (required && !required.includes(role!)) {
    const forbidden = request.nextUrl.clone();
    forbidden.pathname = "/forbidden";
    forbidden.search = `?home=${encodeURIComponent(ROLE_HOME[role!])}`;
    return redirectWithCookies(forbidden, response);
  }

  return response;
}

function signInUrl(request: NextRequest, path: string, params: Record<string, string | undefined>) {
  const u = request.nextUrl.clone();
  u.pathname = path;
  u.search = "";
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u;
}

/** Redirect while keeping any refreshed auth cookies and no-cache headers. */
function redirectWithCookies(to: URL, from: NextResponse) {
  const redirect = NextResponse.redirect(to);
  from.cookies.getAll().forEach((c) => redirect.cookies.set(c));
  for (const h of ["cache-control", "expires", "pragma"]) {
    const v = from.headers.get(h);
    if (v) redirect.headers.set(h, v);
  }
  return redirect;
}

export const config = {
  matcher: [
    // Everything except static assets and images.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
