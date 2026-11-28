"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { sendMagicLink, type MagicLinkState } from "@/app/actions/auth";

const RESEND_AFTER_S = 60; // Supabase allows one link per address per minute

export function MagicLinkForm({ next }: { next?: string }) {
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

  if (state.status === "sent" && !changing) {
    return (
      <div className="grid gap-3" role="status" aria-live="polite">
        <p className="text-sm">
          <span aria-hidden>✉️ </span>
          We sent a sign-in link to <strong>{state.email}</strong>. Open it <strong>in this browser</strong> — it works once, for one hour.
        </p>
        <p className="text-xs text-muted-foreground">No email after a minute? Check spam, or resend. (Staff accounts don&apos;t get links — use staff sign-in.)</p>
        <form action={action} className="flex flex-wrap gap-2">
          <input type="hidden" name="email" value={state.email} />
          {next && <input type="hidden" name="next" value={next} />}
          <Button type="submit" variant="outline" disabled={pending || wait > 0}>
            {pending ? "Sending…" : wait > 0 ? `Resend link in ${wait}s` : "Resend link"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setChanging(true);
              setTimeout(() => emailRef.current?.focus(), 0);
            }}
          >
            Use a different email
          </Button>
        </form>
      </div>
    );
  }

  const err = state.status === "error" ? state : null;
  return (
    <form action={action} onSubmit={() => setChanging(false)} className="grid gap-3" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      <div className="grid gap-2">
        <Label htmlFor="ml-email">Work email</Label>
        <Input
          ref={emailRef}
          id="ml-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          defaultValue={err?.email ?? (state.status === "sent" ? state.email : "")}
          aria-invalid={!!err}
          aria-describedby="ml-status"
        />
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Email me a sign-in link"}</Button>
      <p id="ml-status" role="status" aria-live="polite" className="text-sm">
        {err && <span className={err.kind === "rate_limited" ? "text-amber-700 dark:text-amber-400" : "text-destructive"}>⚠ {err.message}</span>}
      </p>
    </form>
  );
}
