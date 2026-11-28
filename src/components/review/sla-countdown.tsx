"use client";

import { useEffect, useState } from "react";

/** Live "3 h 12 m left" / "Overdue by 2 h" (Section 7.1). Text + icon, never colour alone. */
export function SlaCountdown({ enteredAt, dueAt }: { enteredAt: string | null; dueAt: string | null }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  if (!dueAt) return <span className="text-muted-foreground">No deadline</span>;
  if (now === null) return <span className="text-muted-foreground">…</span>;
  const left = new Date(dueAt).getTime() - now;
  const span = enteredAt ? new Date(dueAt).getTime() - new Date(enteredAt).getTime() : 0;
  const used = span > 0 ? 1 - left / span : 0;
  const fmt = (ms: number) => {
    const m = Math.floor(Math.abs(ms) / 60_000);
    const d = Math.floor(m / 1440);
    const h = Math.floor((m % 1440) / 60);
    return d ? `${d} d ${h} h` : h ? `${h} h ${m % 60} m` : `${m % 60} m`;
  };
  if (left <= 0) return <span className="font-medium text-destructive">⛔ Overdue by {fmt(left)}</span>;
  if (used >= 0.8) return <span className="font-medium text-amber-700 dark:text-amber-400">▲ {fmt(left)} left</span>;
  return <span>{fmt(left)} left</span>;
}
