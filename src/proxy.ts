import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isRole, requiredRolesFor, ROLE_HOME } from "@/lib/auth/roles";

/**
 * Next.js 16 "proxy" (formerly middleware). Two jobs:
 *  1. Refresh the Supabase session cookie on every request.
 *  2. Optimistic role-based routing: /vendor, /reviewer, /admin.
 * Pages re-check with requireRole(), and RLS is the final authority on data.
 */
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

  const { pathname } = request.nextUrl;
  const required = requiredRolesFor(pathname);
  const isLogin = pathname === "/login";

  if (!required && !isLogin) return response;

  if (!user) {
    if (isLogin) return response;
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
    return redirectWithCookies(loginUrl, response);
  }

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  const role = isRole(profile?.role) ? profile.role : null;

  if (!role) {
    // Signed in but no profile: treat as unauthorised rather than guessing a role.
    const forbidden = request.nextUrl.clone();
    forbidden.pathname = "/forbidden";
    forbidden.search = "";
    return redirectWithCookies(forbidden, response);
  }

  if (isLogin) {
    // Already signed in: go to your own area.
    const home = request.nextUrl.clone();
    home.pathname = ROLE_HOME[role];
    home.search = "";
    return redirectWithCookies(home, response);
  }

  if (required && !required.includes(role)) {
    const forbidden = request.nextUrl.clone();
    forbidden.pathname = "/forbidden";
    forbidden.search = `?home=${encodeURIComponent(ROLE_HOME[role])}`;
    return redirectWithCookies(forbidden, response);
  }

  return response;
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
