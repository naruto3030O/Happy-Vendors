"use client";

import { LoaderCircle } from "lucide-react";
import { useRef, useState } from "react";
import { demoSignIn } from "@/app/actions/auth";
import { DemoSelect, useDevMode } from "./dev-mode";

/**
 * Dev mode: open a seeded account with one click (no email, no password). Floats bottom-right
 * above the Dev Mode switch. `options` values are "role" or "role:account" (seeded suppliers).
 * Signing in takes a few seconds, so the panel shows "Signing you in…" with a spinner meanwhile.
 */
export function DemoAccounts({ title, options, next }: { title: string; options: { value: string; label: string }[]; next?: string }) {
  const { on } = useDevMode();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!on) return null;
  return (
    <form ref={form} action={demoSignIn} aria-busy={!!busy} className="hv-gradient fixed right-4 bottom-24 z-[60] w-[calc(100%-2rem)] max-w-[446px] rounded-[28px] px-6 py-6 shadow-[0_4px_24px_rgba(0,0,0,0.12)] md:right-8 md:px-8 md:py-8">
      <p className="text-xl font-medium text-[#3F3F3F] md:text-[28px]">{title}</p>
      {next && <input type="hidden" name="next" value={next} />}
      <div className="mt-5">
        <DemoSelect
          label={title}
          placeholder={busy ? `Signing in as ${busy}…` : "Choose account…"}
          disabled={!!busy}
          options={options}
          onChange={(v) => {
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
          }}
        />
      </div>
      {busy && (
        <p role="status" aria-live="polite" className="mt-4 flex items-center gap-2 text-base text-[#3F3F3F]">
          <LoaderCircle aria-hidden className="size-5 motion-safe:animate-spin" /> Signing you in… this takes a few seconds.
        </p>
      )}
    </form>
  );
}
