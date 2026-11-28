import type { ReactNode } from "react";

type Audience = "vendor" | "staff";

/** Every way someone can arrive at a sign-in page, in plain words. Unknown codes show nothing. */
export function authBanner(params: { signed_out?: string; error?: string }, audience: Audience, idleMinutes: number): { tone: "info" | "warn" | "error"; text: string } | null {
  const saved = audience === "vendor" ? " Your application is saved — sign in again to carry on where you left off." : " Anything you ticked is saved.";
  switch (params.signed_out) {
    case "idle":
      return { tone: "info", text: `You were signed out after ${idleMinutes} minutes without activity.${saved}` };
    case "expired":
      return { tone: "info", text: `Your session expired.${audience === "vendor" ? " Your progress was saved — sign in to continue." : saved}` };
    case "relogin":
      return { tone: "info", text: "For security, please sign in again: a fresh sign-in is required each time you open the browser." };
    case "no_access":
      return { tone: "error", text: "Your account doesn't have access to Happy Vendors. If you think this is a mistake, contact your administrator." };
    case "password_not_allowed":
      return { tone: "warn", text: "Suppliers sign in with an email link, not a password. Enter your email below and we'll send you one." };
    case "manual":
      return { tone: "info", text: "You've signed out." };
  }
  switch (params.error) {
    case "link_expired":
      return { tone: "warn", text: "That sign-in link has expired or was already used. Each link works once, for one hour — request a new one below." };
    case "link_invalid":
      return { tone: "warn", text: "That sign-in link didn't work. Open it in the same browser you requested it from, or request a new one below." };
    case "demo_off":
      return { tone: "warn", text: "Demo accounts are switched off." };
    case "demo_missing":
      return { tone: "error", text: "The demo account isn't set up. Run “npm run demo:reset” and try again." };
  }
  return null;
}

export function Banner({ tone, children }: { tone: "info" | "warn" | "error"; children: ReactNode }) {
  const cls = {
    info: "border-sky-600/40 bg-sky-600/10",
    warn: "border-amber-600/50 bg-amber-500/10",
    error: "border-destructive/40 bg-destructive/10 text-destructive",
  }[tone];
  const icon = { info: "ℹ", warn: "⚠", error: "⛔" }[tone];
  return (
    <p role={tone === "info" ? "status" : "alert"} className={`rounded-lg border p-3 text-sm ${cls}`}>
      <span aria-hidden>{icon} </span>
      {children}
    </p>
  );
}
