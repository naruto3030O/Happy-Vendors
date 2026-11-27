"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { sendMagicLink, signInWithPassword, type LoginState } from "./actions";

const initial: LoginState = {};

export function LoginForms({ next }: { next?: string }) {
  const [pwState, pwAction, pwPending] = useActionState(signInWithPassword, initial);
  const [mlState, mlAction, mlPending] = useActionState(sendMagicLink, initial);

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Vendors</CardTitle>
          <CardDescription>New or returning supplier? We’ll email you a one-time sign-in link. No password needed.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={mlAction} className="grid gap-4" noValidate>
            {next && <input type="hidden" name="next" value={next} />}
            <div className="grid gap-2">
              <Label htmlFor="ml-email">Work email</Label>
              <Input id="ml-email" name="email" type="email" autoComplete="email" required
                aria-invalid={!!mlState.error} aria-describedby="ml-status" />
            </div>
            <Button type="submit" disabled={mlPending}>{mlPending ? "Sending…" : "Email me a sign-in link"}</Button>
            <p id="ml-status" role="status" aria-live="polite" className="text-sm">
              {mlState.error && <span className="text-destructive">⚠ {mlState.error}</span>}
              {mlState.info && <span className="text-emerald-700 dark:text-emerald-400">✓ {mlState.info}</span>}
            </p>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Staff</CardTitle>
          <CardDescription>Reviewers and admins sign in with email and password.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={pwAction} className="grid gap-4" noValidate>
            {next && <input type="hidden" name="next" value={next} />}
            <div className="grid gap-2">
              <Label htmlFor="pw-email">Email</Label>
              <Input id="pw-email" name="email" type="email" autoComplete="username" required
                aria-invalid={!!pwState.error} aria-describedby="pw-status" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pw-password">Password</Label>
              <Input id="pw-password" name="password" type="password" autoComplete="current-password" required
                aria-invalid={!!pwState.error} aria-describedby="pw-status" />
            </div>
            <Button type="submit" disabled={pwPending}>{pwPending ? "Signing in…" : "Sign in"}</Button>
            <p id="pw-status" role="status" aria-live="polite" className="text-sm">
              {pwState.error && <span className="text-destructive">⚠ {pwState.error}</span>}
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
