import type { ReactNode } from "react";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";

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
      return { tone: "warn", text: "That sign-in link expired or was already used. Request a fresh link and open the newest email." };
    case "link_browser":
      return { tone: "warn", text: "This browser is missing the sign-in information for that link. Request a fresh link in this browser and open the newest email here." };
    case "link_invalid":
      return { tone: "warn", text: "We couldn't complete sign-in with that link. Request a fresh link and open the newest email in the same browser." };
    case "demo_off":
      return { tone: "warn", text: "Demo accounts are switched off." };
    case "demo_missing":
      return { tone: "error", text: "The demo account isn't set up. Run “npm run demo:reset” and try again." };
  }
  return null;
}

/** A message line: icon + words, no box (Happy Vendors style). */
export function Banner({ tone, children }: { tone: "info" | "warn" | "error"; children: ReactNode }) {
  const cls = { info: "text-link", warn: "text-[#9A5B00]", error: "text-[#C62828]" }[tone];
  const Icon = { info: Info, warn: TriangleAlert, error: CircleAlert }[tone];
  return (
    <p role={tone === "info" ? "status" : "alert"} className={`flex items-start gap-2 text-sm md:text-base ${cls}`}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
      <span>{children}</span>
    </p>
  );
}
