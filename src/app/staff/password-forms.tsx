"use client";

import { useActionState, useState } from "react";
import { Check, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorText } from "@/components/vendor/fields";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { acceptInviteAction, forgotPasswordAction, resetPasswordAction, type ForgotState, type PasswordState } from "./actions";

const RULES: [string, (p: string) => boolean][] = [
  ["12 or more characters", (p) => p.length >= 12],
  ["a lowercase and an uppercase letter", (p) => /[a-z]/.test(p) && /[A-Z]/.test(p)],
  ["a number", (p) => /\d/.test(p)],
  ["a symbol", (p) => /[^A-Za-z0-9]/.test(p)],
];

/** New password + confirm, with the strength rules ticking as you type (enforced again on the server). */
function PasswordFields({ email }: { email: string }) {
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  return (
    <>
      <input type="hidden" name="username" value={email} autoComplete="username" />
      <div className="grid gap-2.5">
        <Label htmlFor="password">New password</Label>
        <Input id="password" name="password" type={show ? "text" : "password"} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required aria-describedby="pw-rules" />
        <ul id="pw-rules" className="mt-1 grid gap-1 text-sm md:text-base">
          {RULES.map(([label, ok]) => (
            <li key={label} className={`flex items-center gap-2 ${ok(pw) ? "text-link" : "text-soft"}`}>
              {ok(pw) ? <Check aria-hidden className="size-4" strokeWidth={2.5} /> : <Circle aria-hidden className="size-4" strokeWidth={1.5} />} {label}
              <span className="sr-only">{ok(pw) ? " — done" : " — not yet"}</span>
            </li>
          ))}
          <li className="flex items-center gap-2 text-soft"><Circle aria-hidden className="size-4" strokeWidth={1.5} /> not your email name or a common password</li>
        </ul>
      </div>
      <div className="grid gap-2.5">
        <Label htmlFor="confirm">Type it again</Label>
        <Input id="confirm" name="confirm" type={show ? "text" : "password"} autoComplete="new-password" required />
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-base text-ink">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password
      </label>
    </>
  );
}

export function AcceptInviteForm({ token, email, fullName }: { token: string; email: string; fullName: string | null }) {
  const [state, action, pending] = useActionState(acceptInviteAction, {} as PasswordState);
  return (
    <form action={action} className="grid gap-6">
      <input type="hidden" name="token" value={token} />
      <div className="grid gap-2.5">
        <Label htmlFor="full_name">Your name</Label>
        <Input id="full_name" name="full_name" defaultValue={fullName ?? ""} autoComplete="name" required />
      </div>
      <PasswordFields email={email} />
      <Button type="submit" size="lg" className="mt-2 h-16 w-full text-lg" disabled={pending}>{pending ? "Creating your account…" : "Create password and sign in"}</Button>
      {state.error && <div role="alert"><ErrorText>{state.error}</ErrorText></div>}
    </form>
  );
}

export function ResetForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, {} as PasswordState);
  return (
    <form action={action} className="grid gap-6">
      <input type="hidden" name="token" value={token} />
      <PasswordFields email={email} />
      <Button type="submit" size="lg" className="mt-2 h-16 w-full text-lg" disabled={pending}>{pending ? "Saving…" : "Set new password and sign in"}</Button>
      {state.error && <div role="alert"><ErrorText>{state.error}</ErrorText></div>}
    </form>
  );
}

export function ForgotForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, {} as ForgotState);
  if (state.sent) {
    return (
      <div className="grid gap-4 text-base md:text-lg" role="status">
        <p className="flex items-start gap-3"><Check aria-hidden className="mt-1 size-5 shrink-0 text-link" strokeWidth={2.5} /> If that email belongs to a staff account, we&apos;ve sent a reset link. It works once, for one hour.</p>
        {state.demoLink && (
          <div className="hv-gradient grid gap-2 rounded-2xl p-5">
            <p className="text-[#3F3F3F]"><span className="font-medium">Demo</span> – reset link (shown because demo mode is on):</p>
            <Input readOnly value={state.demoLink} aria-label="Password reset link" />
          </div>
        )}
      </div>
    );
  }
  return (
    <form action={action} className="grid gap-6">
      <div className="grid gap-2.5">
        <Label htmlFor="email">Work email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      <Button type="submit" size="lg" className="mt-2 h-16 w-full text-lg" disabled={pending}>{pending ? "Sending…" : "Send reset link"}</Button>
    </form>
  );
}
