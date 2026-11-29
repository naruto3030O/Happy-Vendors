"use client";

import { Clock, OctagonAlert, TriangleAlert } from "lucide-react";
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
  const cls = "inline-flex items-center gap-1.5";
  if (left <= 0) return <span className={`${cls} font-medium text-[#C62828]`}><OctagonAlert aria-hidden className="size-[1.1em]" /> Overdue by {fmt(left)}</span>;
  if (used >= 0.8) return <span className={`${cls} font-medium text-[#9A5B00]`}><TriangleAlert aria-hidden className="size-[1.1em]" /> {fmt(left)} left</span>;
  return <span className={cls}><Clock aria-hidden className="size-[1.1em] text-soft" /> {fmt(left)} left</span>;
}
