"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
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
      <div className="grid gap-1">
        <Label htmlFor="password">New password</Label>
        <Input id="password" name="password" type={show ? "text" : "password"} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required aria-describedby="pw-rules" />
        <ul id="pw-rules" className="grid gap-0.5 text-xs">
          {RULES.map(([label, ok]) => (
            <li key={label} className={ok(pw) ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>
              {ok(pw) ? "✔" : "○"} {label}
            </li>
          ))}
          <li className="text-muted-foreground">○ not your email name or a common password</li>
        </ul>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="confirm">Type it again</Label>
        <Input id="confirm" name="confirm" type={show ? "text" : "password"} autoComplete="new-password" required />
      </div>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password
      </label>
    </>
  );
}

export function AcceptInviteForm({ token, email, fullName }: { token: string; email: string; fullName: string | null }) {
  const [state, action, pending] = useActionState(acceptInviteAction, {} as PasswordState);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="token" value={token} />
      <div className="grid gap-1">
        <Label htmlFor="full_name">Your name</Label>
        <Input id="full_name" name="full_name" defaultValue={fullName ?? ""} autoComplete="name" required />
      </div>
      <PasswordFields email={email} />
      <Button type="submit" disabled={pending}>{pending ? "Creating your account…" : "Create password and sign in"}</Button>
      {state.error && <p role="alert" className="text-sm text-destructive">✖ {state.error}</p>}
    </form>
  );
}

export function ResetForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, {} as PasswordState);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="token" value={token} />
      <PasswordFields email={email} />
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Set new password and sign in"}</Button>
      {state.error && <p role="alert" className="text-sm text-destructive">✖ {state.error}</p>}
    </form>
  );
}

export function ForgotForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, {} as ForgotState);
  if (state.sent) {
    return (
      <div className="grid gap-2 text-sm" role="status">
        <p>If that email belongs to a staff account, we&apos;ve sent a reset link. It works once, for one hour.</p>
        {state.demoLink && (
          <div className="rounded-md border border-dashed border-amber-600/60 bg-amber-500/5 p-2">
            <p>Demo mode — reset link:</p>
            <Input readOnly value={state.demoLink} aria-label="Password reset link" />
          </div>
        )}
      </div>
    );
  }
  return (
    <form action={action} className="grid gap-3">
      <div className="grid gap-1">
        <Label htmlFor="email">Work email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Send reset link"}</Button>
    </form>
  );
}
