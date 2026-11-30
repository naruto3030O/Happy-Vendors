"use client";

import { Check, LoaderCircle } from "lucide-react";
import { useState, useTransition } from "react";
import { setRoleAction } from "../actions";

/** Role picker that saves the moment it changes, with a small "Saved" tick. */
export function RoleSelect({ id, role, label, locked }: { id: string; role: string; label: string; locked?: string }) {
  const [value, setValue] = useState(role);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      <select
        aria-label={label}
        value={value}
        disabled={pending || !!locked}
        title={locked}
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          setSaved(false);
          const fd = new FormData();
          fd.set("id", id);
          fd.set("role", next);
          start(async () => {
            await setRoleAction(fd);
            setSaved(true);
          });
        }}
      >
        <option value="requester">Requester</option>
        <option value="reviewer">Reviewer</option>
        <option value="admin">Admin</option>
      </select>
      <span aria-live="polite" className="inline-flex w-16 items-center gap-1 text-sm">
        {pending ? <LoaderCircle aria-hidden className="size-4 text-soft motion-safe:animate-spin" /> : saved ? <><Check aria-hidden className="size-4 text-link" strokeWidth={2.5} /><span className="text-link">Saved</span></> : null}
      </span>
    </span>
  );
}
