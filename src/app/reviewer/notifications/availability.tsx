"use client";

import { Check } from "lucide-react";
import { useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import { saveAvailabilityAction } from "./actions";

type Value = { outOfOffice: boolean; muteNonUrgent: boolean };

/** Availability as switches that save the moment they change, with a small "Saved" confirmation. */
export function AvailabilityToggles({ initial }: { initial: Value }) {
  const [v, setV] = useState(initial);
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  function change(patch: Partial<Value>) {
    const next = { ...v, ...patch };
    setV(next);
    setNote(null);
    start(async () => {
      const r = await saveAvailabilityAction(next);
      if (r.ok) setNote({ ok: true, text: r.moved ? `Saved — ${r.moved} open case${r.moved === 1 ? "" : "s"} moved to someone available` : "Saved" });
      else {
        setV(v);
        setNote({ ok: false, text: r.error });
      }
    });
  }

  return (
    <div className="grid gap-1">
      <Toggle
        label="I’m out of office"
        hint="Move my open cases to someone available and skip me for new ones."
        checked={v.outOfOffice}
        disabled={pending}
        onChange={(on) => change({ outOfOffice: on })}
      />
      <Toggle
        label="Mute non-urgent emails"
        hint="Assignments, 50 % reminders and the daily digest. Urgent and deadline emails always arrive."
        checked={v.muteNonUrgent}
        disabled={pending}
        onChange={(on) => change({ muteNonUrgent: on })}
      />
      <p role="status" aria-live="polite" className={cn("min-h-6 text-sm md:text-base", note?.ok ? "text-link" : "text-[#C62828]")}>
        {pending ? <span className="text-soft">Saving…</span> : note ? <span className="inline-flex items-center gap-1.5">{note.ok && <Check aria-hidden className="size-4" strokeWidth={2.5} />}{note.text}</span> : null}
      </p>
    </div>
  );
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-6 border-b border-dotted border-[#9A9A9A] py-4">
      <span>
        <span className="block text-base font-medium text-ink md:text-lg">{label}</span>
        <span className="block text-sm text-soft md:text-base">{hint}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative h-8 w-14 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60", checked ? "bg-brand" : "bg-[#D5D5D5]")}
      >
        <span aria-hidden className={cn("absolute top-1 left-1 size-6 rounded-full bg-white shadow transition-transform", checked && "translate-x-6")} />
      </button>
    </label>
  );
}
