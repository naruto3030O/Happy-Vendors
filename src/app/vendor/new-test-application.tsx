"use client";

import { Plus } from "lucide-react";
import { useFormStatus } from "react-dom";
import { useDevMode } from "@/components/hv/dev-mode";
import { btn } from "@/components/hv/ui";
import { startNewDemoApplication } from "./actions";

/**
 * "New application +" — one application per supplier account, so this only exists for the seeded
 * demo supplier in dev mode: it clears that account's application so another test case can run.
 */
export function NewTestApplication() {
  if (!useDevMode().on) return null;
  return (
    <form action={startNewDemoApplication}>
      <Submit />
    </form>
  );
}

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={btn("dark", "md", "px-9 text-lg md:text-xl")} title="Demo: clears this demo account's application">
      {pending ? "Starting…" : "New application"} <Plus aria-hidden className="size-6" strokeWidth={1.5} />
    </button>
  );
}
