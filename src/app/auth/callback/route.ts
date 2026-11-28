import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/roles";
import { BROWSER_SESSION_COOKIE, cookieOptions, SEEN_COOKIE } from "@/lib/auth/session-policy";

/**
 * Email-link landing. Exchanges the one-time code (PKCE) for a session cookie, starts the
 * session-policy cookies, then sends the user on ("/" bounces a signed-in user to their area).
 * Expired / reused links come back from Supabase as error_code=otp_expired.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next")) ?? "/";
  const failed = (kind: "link_expired" | "link_invalid") => NextResponse.redirect(new URL(`/?error=${kind}${next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`, origin));

  if (searchParams.get("error_code") === "otp_expired") return failed("link_expired");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const res = NextResponse.redirect(new URL(next, origin));
      res.cookies.set(SEEN_COOKIE, String(Date.now()), cookieOptions(60 * 60 * 24 * 30));
      res.cookies.set(BROWSER_SESSION_COOKIE, "1", cookieOptions());
      return res;
    }
    // A missing PKCE verifier means the link was opened in another browser; anything else is an old link.
    return failed(/code verifier|pkce/i.test(error.message) ? "link_invalid" : "link_expired");
  }
  return failed("link_invalid");
}
