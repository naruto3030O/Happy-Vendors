import { LoaderCircle } from "lucide-react";

/** Shown at once while a staff page loads (a case can take a few seconds), so a click never looks ignored. */
export function PageLoading({ text = "Loading…" }: { text?: string }) {
  return (
    <div role="status" aria-live="polite" className="grid min-h-[50vh] place-items-center">
      <p className="inline-flex items-center gap-3 text-lg text-soft md:text-xl">
        <LoaderCircle aria-hidden className="size-6 text-brand motion-safe:animate-spin" /> {text}
      </p>
    </div>
  );
}
