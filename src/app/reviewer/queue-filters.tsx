"use client";

import { ChevronDown } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type Opt = { value: string; label: string };

/** Tier ▾ · Deadline ▾ · Waiting ▾ — small dropdowns that update the queue's URL filters. */
export function QueueDropdowns() {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const set = (key: string, value: string) => {
    const q = new URLSearchParams(sp.toString());
    if (value) q.set(key, value);
    else q.delete(key);
    router.push(`${path}${q.size ? `?${q}` : ""}`);
  };
  const dd = (key: string, label: string, options: Opt[]) => (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{label}</span>
      <select
        value={sp.get(key) ?? ""}
        onChange={(e) => set(key, e.target.value)}
        className={`h-10 cursor-pointer appearance-none rounded-full border bg-white pr-10 pl-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand md:text-base ${sp.get(key) ? "border-ink font-medium text-ink" : "border-[#C9C9C9] text-ink"}`}
      >
        <option value="">{label}: any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {label}: {o.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 size-4 text-ink" strokeWidth={1.75} />
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Filters">
      {dd("tier", "Tier", [
        { value: "tier1", label: "Tier 1 · strategic" },
        { value: "high", label: "High" },
        { value: "standard", label: "Standard" },
      ])}
      {dd("sla", "Deadline", [
        { value: "at_risk", label: "At risk" },
        { value: "breached", label: "Past deadline" },
      ])}
      {dd("age", "Waiting", [
        { value: "24h", label: "over 24 h" },
        { value: "48h", label: "over 48 h" },
      ])}
    </div>
  );
}
