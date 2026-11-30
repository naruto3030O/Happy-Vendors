"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Sub = { table: "runs" | "run_stages" | "findings" | "notifications" | "messages"; filter?: string; event?: "INSERT" | "UPDATE" | "*" };

/** How long Realtime may take to connect before the page falls back to polling. */
const CONNECT_GRACE_MS = 6_000;

/**
 * Re-renders the current server page when matching rows change (Supabase Realtime). RLS still
 * applies: the server only sends events for rows this user may SELECT, so a vendor subscribed to
 * `runs` hears only their own runs.
 *
 * Never relies on Realtime alone (live test: a vendor page stayed on "Checking" after the run had
 * finished):
 *  - Once subscribed it re-fetches the page, closing the gap between render and subscribe.
 *  - `poll`: while the page is waiting on something (e.g. "Checking"), it also refreshes every
 *    `pollMs`, and stops when the server re-renders with `poll` off or after `pollForMs`.
 *  - If Realtime hasn't connected within a few seconds, or drops, the page refreshes every
 *    `fallbackMs` instead and says so ("Updating every few seconds").
 */
export function RealtimeRefresh({
  channel,
  subs,
  debounceMs = 400,
  poll = false,
  pollMs = 3_000,
  pollForMs = 180_000,
  fallbackMs = 10_000,
}: {
  channel: string;
  subs: Sub[];
  debounceMs?: number;
  poll?: boolean;
  pollMs?: number;
  pollForMs?: number;
  fallbackMs?: number;
}) {
  const router = useRouter();
  const [state, setState] = useState<BadgeState>("connecting");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = JSON.stringify(subs);

  useEffect(() => {
    const supabase = createClient();
    const ch = supabase.channel(`${channel}-${Math.random().toString(36).slice(2, 8)}`);
    for (const s of JSON.parse(key) as Sub[]) {
      ch.on("postgres_changes", { event: s.event ?? "*", schema: "public", table: s.table, ...(s.filter ? { filter: s.filter } : {}) }, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => router.refresh(), debounceMs);
      });
    }
    const grace = setTimeout(() => setState((s) => (s === "connecting" ? "polling" : s)), CONNECT_GRACE_MS);
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(grace);
        setState("live");
        router.refresh(); // catch anything that changed between render and subscribe
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setState("polling");
    });
    return () => {
      clearTimeout(grace);
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(ch);
    };
  }, [channel, key, debounceMs, router]);

  // Waiting on a result: refresh every few seconds for a while, whatever Realtime does.
  useEffect(() => {
    if (!poll) return;
    const started = Date.now();
    const t = setInterval(() => {
      if (Date.now() - started > pollForMs) return clearInterval(t);
      if (document.visibilityState === "visible") router.refresh();
    }, pollMs);
    return () => clearInterval(t);
  }, [poll, pollMs, pollForMs, router]);

  // Realtime not connected: a slower refresh so the page still updates by itself.
  useEffect(() => {
    if (state !== "polling") return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, fallbackMs);
    return () => clearInterval(t);
  }, [state, fallbackMs, router]);

  return <LiveBadge state={state} />;
}

type BadgeState = "connecting" | "live" | "polling" | "offline";

export function LiveBadge({ state }: { state: BadgeState }) {
  const text = { connecting: "Connecting…", live: "Live", polling: "Updating every few seconds", offline: "Offline — refresh the page" }[state];
  const dot = { connecting: "bg-muted-foreground", live: "bg-brand", polling: "bg-[#E08A00]", offline: "bg-red-600" }[state];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status" aria-live="polite">
      <span aria-hidden className={`size-2 rounded-full ${dot} ${state === "live" ? "motion-safe:animate-pulse" : ""}`} />
      {text}
    </span>
  );
}
