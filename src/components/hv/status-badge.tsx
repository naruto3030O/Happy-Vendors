import { CircleAlert, CircleCheck, CircleDashed, CircleX, LoaderCircle, PenLine } from "lucide-react";
import { vendorStatus } from "@/lib/vendor/status";
import { vendorStatusLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";

/** Status as icon + words (never colour alone). No box around it. */
/** `staff` uses staff wording ("Rejected", "Waiting on vendor"); the default is the supplier's. */
export function StatusText({ status, className, staff }: { status: string | null | undefined; className?: string; staff?: boolean }) {
  const s = vendorStatus(status);
  const Icon = status === "draft" ? PenLine : s.tone === "ok" ? CircleCheck : s.tone === "bad" ? CircleX : s.tone === "action" ? CircleAlert : status === "processing" ? LoaderCircle : CircleDashed;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2",
        s.tone === "ok" && "text-link",
        s.tone === "bad" && "text-[#C62828]",
        s.tone === "action" && "text-[#9A5B00]",
        (s.tone === "muted" || s.tone === "progress") && "text-ink",
        className,
      )}
    >
      <Icon aria-hidden strokeWidth={1.75} className={cn("size-5 shrink-0", status === "processing" && "motion-safe:animate-spin")} />
      {staff ? vendorStatusLabel(status) : s.label}
    </span>
  );
}
