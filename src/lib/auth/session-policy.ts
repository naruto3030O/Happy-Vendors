/**
 * Session policy (Sections 11 and 13), as pure functions the proxy applies on every request.
 * No server-only imports: the proxy runs outside the React server environment.
 *
 *  - Idle timeout: `hv_seen` (httpOnly) holds the time of the last request. If it is older than the
 *    admin's idle timeout, the session is ended ("expired"). The open tab has its own timer with a
 *    60-second warning (components/idle-timer.tsx) and pings while the person is active.
 *  - "Require re-login every session": `hv_bs` is a browser-session cookie (no expiry). A session
 *    that outlives the browser (no hv_bs) is ended ("relogin").
 *  - Vendors never sign in with a password: a vendor session whose JWT says it was created by
 *    password (amr) is ended, even if someone set a password through the Auth API directly.
 */
import type { Role } from "./roles";

export const SEEN_COOKIE = "hv_seen";
export const BROWSER_SESSION_COOKIE = "hv_bs";
/** Request header the proxy adds when it ended a session during a server action / API call. */
export const SIGNED_OUT_HEADER = "x-hv-signed-out";

export type SignedOutReason = "idle" | "expired" | "relogin" | "no_access" | "manual" | "password_not_allowed";
export const SIGNED_OUT_REASONS: readonly SignedOutReason[] = ["idle", "expired", "relogin", "no_access", "manual", "password_not_allowed"];

export type PolicyInput = {
  now: number;
  seenAt: number | null;
  browserSession: boolean;
  idleTimeoutMinutes: number;
  requireReloginEverySession: boolean;
};

export function sessionVerdict(p: PolicyInput): "ok" | "expired" | "relogin" {
  if (p.requireReloginEverySession && !p.browserSession) return "relogin";
  if (p.seenAt !== null && Number.isFinite(p.seenAt) && p.now - p.seenAt > p.idleTimeoutMinutes * 60_000) return "expired";
  return "ok";
}

/** Refresh hv_seen at most once a minute (fewer Set-Cookie headers). */
export function shouldTouch(now: number, seenAt: number | null): boolean {
  return seenAt === null || now - seenAt > 60_000;
}

/** Payload of a JWT, WITHOUT verifying it — only call on a token Supabase has already validated (getUser). */
export function jwtPayload(token: string | undefined | null): Record<string, unknown> | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    return JSON.parse(atob(b64)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function signedInWithPassword(payload: Record<string, unknown> | null): boolean {
  const amr = payload?.amr;
  return Array.isArray(amr) && amr.some((a) => (a as { method?: string })?.method === "password");
}

/** Which sign-in page a protected path belongs to. */
export function signInPathFor(pathOrRole: string): "/" | "/staff" {
  if (pathOrRole === "reviewer" || pathOrRole === "admin") return "/staff";
  return pathOrRole.startsWith("/reviewer") || pathOrRole.startsWith("/admin") || pathOrRole.startsWith("/staff") ? "/staff" : "/";
}

export function signInPathForRole(role: Role): "/" | "/staff" {
  return role === "vendor" ? "/" : "/staff";
}

export const cookieOptions = (maxAgeSeconds?: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  ...(maxAgeSeconds ? { maxAge: maxAgeSeconds } : {}),
});

/** Staff lockout (Section 13 "rate limits: login attempts"): N failures in the window locks the email. */
export const LOCKOUT = { maxFailures: 5, windowMinutes: 15 } as const;

export function isLockedOut(failuresInWindow: number): boolean {
  return failuresInWindow >= LOCKOUT.maxFailures;
}
