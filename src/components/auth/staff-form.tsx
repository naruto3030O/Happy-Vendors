"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signInStaff, type StaffState } from "@/app/actions/auth";

export function StaffForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(signInStaff, {} as StaffState);
  return (
    <form action={action} className="grid gap-4" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      <div className="grid gap-2">
        <Label htmlFor="pw-email">Email</Label>
        <Input id="pw-email" name="email" type="email" autoComplete="username" required aria-invalid={!!state.error} aria-describedby="pw-status" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="pw-password">Password</Label>
        <Input id="pw-password" name="password" type="password" autoComplete="current-password" required aria-invalid={!!state.error} aria-describedby="pw-status" />
      </div>
      <Button type="submit" disabled={pending || state.kind === "locked"}>{pending ? "Signing in…" : "Sign in"}</Button>
      <Link href="/staff/forgot" className="justify-self-start text-sm underline">Forgot password?</Link>
      <div id="pw-status" role="status" aria-live="polite" className="text-sm">
        {state.error && (
          <p className="text-destructive">
            ⚠ {state.error}
            {state.kind === "vendor" && (
              <>
                {" "}
                <Link href="/" className="underline">Go to the supplier sign-in</Link>
              </>
            )}
          </p>
        )}
      </div>
    </form>
  );
}
