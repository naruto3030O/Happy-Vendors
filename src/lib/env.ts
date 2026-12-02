// Public env vars must be referenced literally so Next.js can inline them in the browser bundle.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export function supabasePublicEnv() {
  if (!url || !publishableKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Fill in .env.local (see .env.example).",
    );
  }
  return { url, publishableKey };
}

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const clean = (u: string | undefined | null) => (u ? u.trim().replace(/\/+$/, "") : "");
const https = (host: string | undefined) => (host ? `https://${host.replace(/^https?:\/\//, "").replace(/\/+$/, "")}` : "");

/**
 * The origins our emailed links may point at: the configured site URL and, on Vercel, the
 * production / deployment / branch URLs Vercel sets itself. localhost only outside Vercel.
 */
export function trustedOrigins(env: Record<string, string | undefined> = process.env): string[] {
  const onVercel = !!env.VERCEL;
  const configured = clean(env.NEXT_PUBLIC_SITE_URL);
  return [configured, https(env.VERCEL_PROJECT_PRODUCTION_URL), https(env.VERCEL_URL), https(env.VERCEL_BRANCH_URL)].filter((o) => o && !(onVercel && LOCAL.test(o)));
}

/**
 * Base URL for links in emails (sign-in, invites, password resets, fix links).
 *  1. The origin of the request being handled, when it is one of ours (or localhost in local
 *     development). Never an arbitrary Host header: links carry one-time tokens.
 *  2. Otherwise (background jobs) NEXT_PUBLIC_SITE_URL, except that on Vercel a localhost value is
 *     ignored in favour of the production URL Vercel provides.
 *  3. http://localhost:3000 only when nothing else is known (local development).
 */
export function siteUrl(requestOrigin?: string | null, env: Record<string, string | undefined> = process.env): string {
  const trusted = trustedOrigins(env);
  const origin = clean(requestOrigin);
  if (origin && (trusted.includes(origin) || (!env.VERCEL && LOCAL.test(origin)))) return origin;
  return trusted[0] || "http://localhost:3000";
}

/** "https://example.com" from the proxy headers of a request (x-forwarded-host / host). */
export function originFromHeaders(h: { get(name: string): string | null }): string | null {
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim();
  if (!host) return null;
  const proto = (h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https")).split(",")[0].trim();
  return `${proto}://${host}`;
}
