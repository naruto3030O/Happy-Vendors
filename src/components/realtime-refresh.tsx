"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Sub = { table: "runs" | "run_stages" | "findings" | "notifications" | "messages"; filter?: string; event?: "INSERT" | "UPDATE" | "*" };

/**
 * Re-renders the current server page when matching rows change (Supabase Realtime).
 * Replaces meta-refresh polling. RLS still applies: the server only sends events for rows
 * this user may SELECT, so a vendor subscribed to `runs` hears only their own runs.
 */
export function RealtimeRefresh({ channel, subs, debounceMs = 400 }: { channel: string; subs: Sub[]; debounceMs?: number }) {
  const router = useRouter();
  const [state, setState] = useState<"connecting" | "live" | "offline">("connecting");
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
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setState("live");
        router.refresh(); // catch anything that changed between render and subscribe
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setState("offline");
    });
    return () => {
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(ch);
    };
  }, [channel, key, debounceMs, router]);

  return <LiveBadge state={state} />;
}

export function LiveBadge({ state }: { state: "connecting" | "live" | "offline" }) {
  const text = { connecting: "Connecting…", live: "Live", offline: "Offline — refresh the page" }[state];
  const dot = { connecting: "bg-muted-foreground", live: "bg-emerald-600", offline: "bg-red-600" }[state];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status" aria-live="polite">
      <span aria-hidden className={`size-2 rounded-full ${dot} ${state === "live" ? "motion-safe:animate-pulse" : ""}`} />
      {text}
    </span>
  );
}
