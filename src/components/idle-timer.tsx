"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { signOutIdle } from "@/app/actions/auth";

const WARN_S = 60;
const PING_EVERY_MS = 4 * 60_000;
const KEY = "hv_last_activity";

/**
 * Idle timeout from the admin's session policy (Section 13): a warning 60 seconds before sign-out
 * with "Stay signed in". Activity in any tab counts (shared through localStorage). While someone is
 * active, a ping keeps the server-side idle cookie fresh, so the proxy doesn't end a session that is
 * in use. Work is saved server-side as it happens, so signing out never loses it.
 */
export function IdleTimer({ timeoutMinutes }: { timeoutMinutes: number }) {
  const pathname = usePathname();
  const router = useRouter();
  const timeoutMs = timeoutMinutes * 60_000;
  const last = useRef(0);
  const lastPing = useRef(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const signingOut = useRef(false);

  const read = () => {
    try {
      const v = Number(localStorage.getItem(KEY));
      return Number.isFinite(v) && v > last.current ? v : last.current;
    } catch {
      return last.current;
    }
  };

  const ping = useCallback(async () => {
    lastPing.current = Date.now();
    try {
      const r = await fetch("/api/session/ping", { cache: "no-store" });
      if (r.status === 401 && !signingOut.current) router.push(`${pathname.startsWith("/vendor") ? "/" : "/staff"}?signed_out=expired&next=${encodeURIComponent(pathname)}`);
    } catch {
      // offline: the next activity retries
    }
  }, [pathname, router]);

  const touch = useCallback(() => {
    last.current = Date.now();
    try {
      localStorage.setItem(KEY, String(last.current));
    } catch {
      // private mode: this tab still works on its own
    }
    if (Date.now() - lastPing.current > PING_EVERY_MS) void ping();
  }, [ping]);

  useEffect(() => {
    last.current ||= Date.now();
    lastPing.current ||= Date.now();
    let lastMove = 0;
    const onMove = () => {
      if (Date.now() - lastMove > 5000) {
        lastMove = Date.now();
        touch();
      }
    };
    const events = ["keydown", "pointerdown", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    window.addEventListener("pointermove", onMove, { passive: true });
    const tick = setInterval(() => {
      const left = timeoutMs - (Date.now() - read());
      if (left <= 0 && !signingOut.current) {
        signingOut.current = true;
        void signOutIdle(pathname);
      } else setRemaining(left <= WARN_S * 1000 ? Math.ceil(left / 1000) : null);
    }, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      window.removeEventListener("pointermove", onMove);
      clearInterval(tick);
    };
  }, [timeoutMs, touch, pathname]);

  if (remaining === null) return null;
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="idle-h" aria-describedby="idle-d" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-lg border bg-background p-5 shadow-lg">
        <h2 id="idle-h" className="font-semibold">Still there?</h2>
        <p id="idle-d" className="mt-2 text-sm text-muted-foreground">
          For security you’ll be signed out in <strong aria-live="polite">{remaining} s</strong>. Your work is saved.
        </p>
        <div className="mt-4 flex gap-2">
          <Button autoFocus onClick={() => { touch(); void ping(); setRemaining(null); }}>Stay signed in</Button>
          <Button variant="outline" onClick={() => { signingOut.current = true; void signOutIdle(pathname); }}>Sign out now</Button>
        </div>
      </div>
    </div>
  );
}
