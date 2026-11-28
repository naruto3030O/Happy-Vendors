import type { DocumentSlot } from "@/lib/vendor/form";

/** Small schematic of what the right document looks like (Section 16: "an example thumbnail"). */
export function SlotThumbnail({ slot }: { slot: DocumentSlot }) {
  const common = { className: "h-14 w-20 shrink-0 text-muted-foreground", fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": true as const };
  switch (slot) {
    case "cancelled_cheque":
      return (
        <svg viewBox="0 0 80 56" {...common}>
          <rect x="2" y="12" width="76" height="32" rx="2" />
          <path d="M8 20h30M8 26h20M48 36h24M8 38h14" />
          <path d="M10 42 70 14" strokeWidth="2.5" className="text-destructive" stroke="currentColor" />
          <text x="40" y="31" fontSize="7" textAnchor="middle" fill="currentColor" stroke="none" transform="rotate(-25 40 30)">CANCELLED</text>
        </svg>
      );
    case "pan_card":
      return (
        <svg viewBox="0 0 80 56" {...common}>
          <rect x="10" y="6" width="60" height="44" rx="4" />
          <rect x="16" y="16" width="14" height="18" rx="1" />
          <path d="M36 18h26M36 24h20M36 30h24M16 42h30" />
        </svg>
      );
    case "gst_certificate":
    case "incorporation_certificate":
    case "msme_certificate":
    case "other":
      return (
        <svg viewBox="0 0 80 56" {...common}>
          <path d="M22 2h30l10 10v42H22z" />
          <path d="M52 2v10h10M28 14h18M28 22h28M28 28h28M28 34h20M28 40h24" />
          {slot !== "other" && <circle cx="54" cy="46" r="5" />}
        </svg>
      );
  }
}
