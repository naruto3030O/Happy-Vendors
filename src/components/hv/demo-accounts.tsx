"use client";

import { LoaderCircle } from "lucide-react";
import { useRef, useState } from "react";
import { demoSignIn } from "@/app/actions/auth";
import { cn } from "@/lib/utils";
import { DemoSelect, useDevMode } from "./dev-mode";

/**
 * Dev mode: open a seeded account with one click (no email, no password). `options` values are
 * "role" or "role:account" (seeded suppliers). Signing in takes a few seconds, so it shows
 * "Signing you in…" with a spinner meanwhile.
 *  - "float": a card bottom-right above the Dev Mode switch. Hidden while any modal is open
 *    (the modal marks <html data-modal="open">), so it never covers a popup's buttons.
 *  - "inline": a small "Demo accounts" dropdown inside a form (the sign-in popup, /staff).
 */
export function DemoAccounts({ title, options, next, variant = "float", className }: { title: string; options: { value: string; label: string }[]; next?: string; variant?: "float" | "inline"; className?: string }) {
  const { on } = useDevMode();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!on) return null;
  const choose = (v: string) => {
    if (!v || !form.current) return;
    const [role, account] = v.split(":");
    for (const [k, val] of [["role", role], ["account", account ?? ""]]) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = k;
      input.value = val;
      form.current.appendChild(input);
    }
    setBusy(options.find((o) => o.value === v)?.label.split(" — ")[0] ?? "demo account");
    form.current.requestSubmit();
  };
  const status = busy && (
    <p role="status" aria-live="polite" className={variant === "inline" ? "mt-2 flex items-center gap-2 text-sm text-[#3F3F3F]" : "mt-4 flex items-center gap-2 text-base text-[#3F3F3F]"}>
      <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" /> Signing you in… this takes a few seconds.
    </p>
  );
  if (variant === "inline") {
    return (
      <form ref={form} action={demoSignIn} aria-busy={!!busy} className={cn("hv-gradient mt-4 grid gap-2 rounded-2xl px-4 py-3", className)}>
        {next && <input type="hidden" name="next" value={next} />}
        <label className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[#3F3F3F]">
          <span className="font-medium">Demo accounts</span>
          <select
            defaultValue=""
            disabled={!!busy}
            onChange={(e) => choose(e.target.value)}
            className="h-10 min-w-0 flex-1 cursor-pointer rounded-xl bg-white px-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60"
          >
            <option value="" disabled>
              {busy ? `Signing in as ${busy}…` : "Choose account…"}
            </option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {status}
      </form>
    );
  }
  return (
    <form ref={form} action={demoSignIn} aria-busy={!!busy} className="hv-demo-float hv-gradient fixed right-4 bottom-24 z-[60] w-[calc(100%-2rem)] max-w-[27.875rem] rounded-[1.75rem] px-6 py-6 shadow-[0_0.25rem_1.5rem_rgba(0,0,0,0.12)] md:right-8 md:px-8 md:py-8">
      <p className="text-xl font-medium text-[#3F3F3F] md:text-[1.75rem]">{title}</p>
      {next && <input type="hidden" name="next" value={next} />}
      <div className="mt-5">
        <DemoSelect label={title} placeholder={busy ? `Signing in as ${busy}…` : "Choose account…"} disabled={!!busy} options={options} onChange={choose} />
      </div>
      {status}
    </form>
  );
}
