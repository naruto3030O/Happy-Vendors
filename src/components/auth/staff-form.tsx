"use client";

import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { useActionState, useState } from "react";
import { signInStaff, type StaffState } from "@/app/actions/auth";
import { inputClass } from "@/components/vendor/fields";
import { btn, linkText, Note } from "@/components/hv/ui";

export function StaffForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(signInStaff, {} as StaffState);
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="grid gap-6" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      <div className="grid gap-2.5">
        <label htmlFor="pw-email" className="text-base font-medium text-ink md:text-xl">Work email</label>
        <input id="pw-email" name="email" type="email" autoComplete="username" required placeholder="name@company.com" aria-invalid={!!state.error} aria-describedby="pw-status" className={inputClass} />
      </div>
      <div className="grid gap-2.5">
        <div className="flex items-center justify-between">
          <label htmlFor="pw-password" className="text-base font-medium text-ink md:text-xl">Password</label>
          <Link href="/staff/forgot" className={`${linkText} text-sm md:text-base`}>Forgot password?</Link>
        </div>
        <div className="relative">
          <input id="pw-password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required aria-invalid={!!state.error} aria-describedby="pw-status" className={`${inputClass} pr-14`} />
          <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} className="absolute top-1/2 right-3 grid size-10 -translate-y-1/2 place-items-center rounded-full text-soft hover:bg-fill hover:text-ink">
            {show ? <EyeOff className="size-5" strokeWidth={1.5} /> : <Eye className="size-5" strokeWidth={1.5} />}
          </button>
        </div>
      </div>
      <div id="pw-status" role="status" aria-live="polite" className="min-h-6">
        {state.error && (
          <Note tone={state.kind === "locked" || state.kind === "rate_limited" ? "warn" : "error"}>
            {state.error}
            {state.kind === "vendor" && (
              <>
                {" "}
                <Link href="/" className={linkText}>Go to the supplier sign-in</Link>
              </>
            )}
          </Note>
        )}
      </div>
      <button type="submit" disabled={pending || state.kind === "locked"} className={btn("dark", "lg", "h-16 w-full text-lg md:text-xl")}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
