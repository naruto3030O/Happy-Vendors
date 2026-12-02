"use client";

import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { useDevMode } from "@/components/hv/dev-mode";
import { Modal } from "@/components/hv/modal";
import { btn } from "@/components/hv/ui";
import { clearTestApplications } from "./actions";

/**
 * Dev Mode helpers for the seeded demo supplier (one application per account otherwise).
 *  - "New application" only starts a new draft next to the existing applications. It never deletes.
 *  - "Clear my test applications" is the separate, destructive one: it asks first and says how many
 *    applications will be deleted.
 */
export function DemoApplicationActions({ count, canStartNew }: { count: number; canStartNew: boolean }) {
  const [confirming, setConfirming] = useState(false);
  if (!useDevMode().on) return null;
  const n = `${count} application${count === 1 ? "" : "s"}`;
  return (
    <>
      {canStartNew && (
        <Link href="/vendor/apply?new=1" className={btn("dark", "md", "px-9 text-lg md:text-xl")}>
          New application <Plus aria-hidden className="size-6" strokeWidth={1.5} />
        </Link>
      )}
      {count > 0 && (
        <button type="button" onClick={() => setConfirming(true)} className={btn("outline", "md", "px-7")}>
          <Trash2 aria-hidden className="size-5" strokeWidth={1.5} /> Clear my test applications
        </button>
      )}
      <Modal open={confirming} onClose={() => setConfirming(false)} label="Clear my test applications">
        <h2 className="text-2xl font-semibold text-ink md:text-[1.875rem]">Delete {n}?</h2>
        <p className="mt-4 text-base text-ink md:text-lg">
          This permanently deletes all {n} on this demo account, with their uploaded documents, checks and messages. It can’t be undone. Other suppliers’ applications are not touched.
        </p>
        <form action={clearTestApplications} className="mt-8 flex flex-wrap gap-4">
          <input type="hidden" name="expected" value={count} />
          <ConfirmButton label={`Delete ${n}`} />
          <button type="button" onClick={() => setConfirming(false)} className={btn("outline", "md")}>
            Cancel
          </button>
        </form>
      </Modal>
    </>
  );
}

function ConfirmButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={btn("dark", "md", "bg-[#B3261E] hover:bg-[#8C1D18]")}>
      {pending ? "Deleting…" : label}
    </button>
  );
}
