"use client";

import Link from "next/link";
import { ArrowRight, Mail } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { demoSignIn, sendMagicLink, type MagicLinkState } from "@/app/actions/auth";
import { DemoSelect, useDevMode } from "./dev-mode";
import { btn, linkText, Note, TextButton } from "./ui";

const RESEND_AFTER_S = 60; // Supabase allows one link per address per minute
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * The supplier sign-in card (inside the landing-page modal): email → one-time link.
 * States: enter email · sending · "Check your inbox" with resend countdown · errors · arrival banners
 * (signed out for being idle, link expired, …).
 */
export function SupplierSignIn({ next, banner }: { next?: string; banner?: { tone: "info" | "warn" | "error"; text: string } | null }) {
  const [state, action, pending] = useActionState(sendMagicLink, { status: "idle" } as MagicLinkState);
  const [changing, setChanging] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const emailRef = useRef<HTMLInputElement>(null);

  const sentAt = state.status === "sent" ? state.sentAt : null;
  useEffect(() => {
    if (!sentAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [sentAt]);
  const wait = sentAt ? Math.min(RESEND_AFTER_S, Math.max(0, RESEND_AFTER_S - Math.floor((now - sentAt) / 1000))) : 0;
  const staffHref = next ? `/staff?next=${encodeURIComponent(next)}` : "/staff";

  const heading = (
    <div>
      <h2 className="text-[40px] leading-tight font-semibold text-ink md:text-5xl">
        Sign <span className="text-brand">in</span>
      </h2>
      <p className="mt-1 text-lg font-medium text-ink md:text-2xl">Become a Happy Vendors supplier</p>
    </div>
  );
  const footer = (
    <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-[#C9C9C9] pt-8">
      <p className="text-lg font-medium text-ink md:text-2xl">Not a vendor?</p>
      <Link href={staffHref} className={`${linkText} inline-flex items-center gap-2 text-lg md:text-2xl`}>
        Staff log-in <ArrowRight aria-hidden className="size-5" strokeWidth={1.5} />
      </Link>
    </div>
  );

  if (state.status === "sent" && !changing) {
    return (
      <div>
        {heading}
        <div className="mt-10 flex items-center gap-4 rounded-2xl bg-mint px-5 py-5" role="status" aria-live="polite">
          <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-white text-link">
            <Mail aria-hidden className="size-8" strokeWidth={1.5} />
          </span>
          <span>
            <span className="block text-lg font-semibold text-ink md:text-xl">Check your inbox</span>
            <span className="block text-base text-ink">We sent a sign-in link to</span>
          </span>
        </div>
        <div className="mt-8 flex items-center justify-between gap-3 rounded-2xl border border-line bg-fill px-5 py-5">
          <span className="min-w-0 truncate text-lg text-ink md:text-xl">{state.email}</span>
          <TextButton
            className="shrink-0 text-lg md:text-xl"
            onClick={() => {
              setChanging(true);
              setTimeout(() => emailRef.current?.focus(), 0);
            }}
          >
            Change<span className="sr-only"> email address</span>
          </TextButton>
        </div>
        <p className="mt-3 text-base text-soft">The link works once and expires in 1 hour. Open it in this browser.</p>
        <div className="mt-8 grid grid-cols-2 gap-4">
          <a href="https://mail.google.com/mail/u/0/#inbox" target="_blank" rel="noreferrer" className={btn("outline", "lg", "h-16 border-line text-lg font-semibold")}>Open Gmail</a>
          <a href="https://outlook.live.com/mail/0/" target="_blank" rel="noreferrer" className={btn("outline", "lg", "h-16 border-line text-lg font-semibold")}>Open Outlook</a>
        </div>
        <form action={action} className="mt-6">
          <input type="hidden" name="email" value={state.email} />
          {next && <input type="hidden" name="next" value={next} />}
          <button type="submit" disabled={pending || wait > 0} className={btn(wait > 0 ? "soft" : "dark", "lg", `h-16 w-full text-lg ${wait > 0 ? "!bg-[#DCDCDC] !text-[#5E5E5E] !opacity-100 shadow-none" : ""}`)}>
            {pending ? "Sending…" : wait > 0 ? `Resend in ${mmss(wait)}` : "Resend link"}
          </button>
        </form>
        <p className="mt-4 text-center text-base text-soft">Didn’t get the email? Check your spam folder</p>
        {footer}
      </div>
    );
  }

  const err = state.status === "error" ? state : null;
  return (
    <div>
      {heading}
      {banner && (
        <Note tone={banner.tone === "error" ? "error" : banner.tone === "warn" ? "warn" : "link"} role={banner.tone === "info" ? "status" : "alert"} className="mt-5">
          {banner.text}
        </Note>
      )}
      <p className="mt-6 text-base text-ink md:text-xl">We’ll email you a one-time sign-in link. No password needed — your application is saved, so you can continue on any device.</p>
      <form action={action} onSubmit={() => setChanging(false)} className="mt-10 grid gap-3" noValidate>
        {next && <input type="hidden" name="next" value={next} />}
        <label htmlFor="ml-email" className="text-lg font-medium text-ink md:text-xl">Business email</label>
        <input
          ref={emailRef}
          id="ml-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder="name@yourcompany.com"
          defaultValue={err?.email ?? (state.status === "sent" ? state.email : "")}
          aria-invalid={!!err}
          aria-describedby="ml-status"
          className="h-16 w-full rounded-2xl border border-[#BDBDBD] bg-white px-4 text-lg text-ink outline-none placeholder:text-[#ADADAD] focus:border-ink focus:ring-2 focus:ring-brand/30 aria-invalid:border-[#C62828]"
        />
        <div id="ml-status" role="status" aria-live="polite" className="min-h-6">
          {err && <Note tone={err.kind === "rate_limited" ? "warn" : "error"}>{err.message}</Note>}
        </div>
        <button type="submit" disabled={pending} className={btn("dark", "lg", "mt-6 h-[70px] w-full text-lg md:text-xl")}>
          {pending ? "Sending…" : "Email me a sign-in link"}
        </button>
      </form>
      {footer}
    </div>
  );
}

const DEMO_VENDORS = [
  { value: "vendor", label: "Vikram Vendor — new supplier, starts a fresh application" },
  { value: "msme", label: "Kaveri Spices — invited MSME, waiting for review" },
  { value: "existing", label: "Sharma Traders — already approved supplier" },
];

/** Dev mode: open a seeded supplier account with one click (no email). Bottom-right, above the switch. */
export function DemoVendorAccounts({ next }: { next?: string }) {
  const { on } = useDevMode();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  if (!on) return null;
  return (
    <form ref={form} action={demoSignIn} className="hv-gradient fixed right-4 bottom-24 z-[60] w-[calc(100%-2rem)] max-w-[446px] rounded-[28px] px-6 py-6 shadow-[0_4px_24px_rgba(0,0,0,0.12)] md:right-8 md:px-8 md:py-8">
      <p className="text-xl font-medium text-[#3F3F3F] md:text-[28px]">Demo vendor accounts</p>
      <input type="hidden" name="role" value="vendor" />
      {next && <input type="hidden" name="next" value={next} />}
      <div className="mt-5">
        <DemoSelect
          label="Demo vendor account"
          placeholder={busy ? "Signing in…" : "Choose account…"}
          disabled={busy}
          options={DEMO_VENDORS}
          onChange={(v) => {
            if (!v || !form.current) return;
            const input = document.createElement("input");
            input.type = "hidden";
            input.name = "account";
            input.value = v;
            form.current.appendChild(input);
            setBusy(true);
            form.current.requestSubmit();
          }}
        />
      </div>
    </form>
  );
}
