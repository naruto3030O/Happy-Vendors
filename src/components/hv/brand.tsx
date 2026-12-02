import Image from "next/image";
import Link from "next/link";
import { CreditCard, FileBadge, Landmark, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import type { DocumentSlot } from "@/lib/vendor/form";
import { IconDisc } from "./ui";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex shrink-0 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand" aria-label="Happy Vendors home">
      <Image src="/brand/logo.png" alt="Happy Vendors" width={159} height={47} priority className="h-8 w-auto md:h-9" />
    </Link>
  );
}

/** The dotted rule under every header. */
export function HeaderRule() {
  return <div aria-hidden className="border-b border-dotted border-[#9A9A9A]" />;
}

/**
 * Pinned to the bottom of the window (like the Dev Mode switch, which sits on the same line), so it
 * never jumps when content above it grows. An in-flow spacer of the same height keeps the last
 * content from hiding behind it.
 */
export function SiteFooter({ staffHref = "/staff", helpHref = "/vendor/help" }: { staffHref?: string; helpHref?: string }) {
  return (
    <>
      {/* Phones (< 640px): the footer sits in normal flow at the page bottom, so it never covers
          buttons. Wider screens: pinned to the bottom, with room for the Dev Mode switch. */}
      <div aria-hidden className="hidden h-[3.5rem] shrink-0 sm:block" />
      <footer className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[#EFEFEF] bg-white px-4 py-4 text-sm text-soft sm:fixed sm:inset-x-0 sm:bottom-0 sm:z-20 sm:mt-0 sm:h-[3.5rem] sm:flex-nowrap sm:bg-white/95 sm:py-0 sm:pr-40 sm:text-[max(14px,0.875rem)] sm:backdrop-blur-sm md:justify-center md:px-40">
      <span className="inline-block">© 2026 Happy Vendors</span>
      <nav aria-label="Footer" className="inline-flex flex-wrap gap-x-1">
        <Link href="/privacy" className="hover:text-ink hover:underline">Privacy</Link>
        <span aria-hidden>·</span>
        <Link href="/terms" className="hover:text-ink hover:underline">Terms</Link>
        <span aria-hidden>·</span>
        <Link href={helpHref} className="hover:text-ink hover:underline">Help</Link>
        <span aria-hidden>·</span>
        <Link href={staffHref} className="hover:text-ink hover:underline">Employee sign-in</Link>
      </nav>
      </footer>
    </>
  );
}

const SLOT_ICON: Partial<Record<DocumentSlot, ReactNode>> = {
  gst_certificate: <FileBadge strokeWidth={1.5} className="size-7 md:size-9" />,
  pan_card: <CreditCard strokeWidth={1.5} className="size-7 md:size-9" />,
  cancelled_cheque: <Landmark strokeWidth={1.5} className="size-7 md:size-9" />,
  incorporation_certificate: <ShieldCheck strokeWidth={1.5} className="size-7 md:size-9" />,
  msme_certificate: <FileBadge strokeWidth={1.5} className="size-7 md:size-9" />,
};

export function SlotIcon({ slot }: { slot: DocumentSlot }) {
  return <IconDisc>{SLOT_ICON[slot] ?? <FileBadge strokeWidth={1.5} className="size-7 md:size-9" />}</IconDisc>;
}

/** Short names and sub-lines used on the cards (the long "must show" text is in lib/vendor/form). */
export const SLOT_CARD: Record<DocumentSlot, { title: string; sub: string }> = {
  gst_certificate: { title: "GST certificate", sub: "Form REG-06" },
  pan_card: { title: "PAN card", sub: "Company or entity PAN" },
  cancelled_cheque: { title: "Cancelled cheque", sub: "With bank A/c number" },
  incorporation_certificate: { title: "Incorporation certificate", sub: "Companies and LLPs" },
  msme_certificate: { title: "Udyam (MSME) certificate", sub: "Optional · micro, small or medium enterprises" },
  other: { title: "Other document", sub: "Optional" },
};

/** Small file-type badge next to a file name (PDF red, image grey). */
export function FileTypeIcon({ name }: { name: string }) {
  const pdf = /\.pdf$/i.test(name);
  return (
    <svg aria-hidden viewBox="0 0 24 28" className="h-7 w-6 shrink-0">
      <path d="M3 1h12l6 6v18a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Z" fill={pdf ? "#E53935" : "#E0E0E0"} />
      <path d="M15 1v4a2 2 0 0 0 2 2h4" fill={pdf ? "#FF8A80" : "#BDBDBD"} />
      <text x="11" y="21" textAnchor="middle" fontSize="6.5" fontWeight="700" fill={pdf ? "#fff" : "#C62828"} fontFamily="sans-serif">
        {pdf ? "PDF" : "IMG"}
      </text>
    </svg>
  );
}
