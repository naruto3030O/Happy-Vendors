"use client";

import Image from "next/image";
import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Centered white card over a blurred, dimmed page (the sign-in and "checking your documents"
 * screens). Esc and the round close button close it when `onClose` is given; focus moves into the
 * card and back to where it was on close; the page behind doesn't scroll.
 */
export function Modal({ open, onClose, label, children, className }: { open: boolean; onClose?: () => void; label: string; children: ReactNode; className?: string }) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Floating helpers (the demo accounts card) hide while a modal is open.
    const root = document.documentElement;
    root.dataset.modal = "open";
    const t = setTimeout(() => {
      const first = card.current?.querySelector<HTMLElement>("input, select, textarea, button:not([data-close]), a[href]");
      (first ?? card.current)?.focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onClose) onClose();
      if (e.key === "Tab" && card.current) {
        const f = [...card.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])")];
        if (!f.length) return;
        const [a, z] = [f[0], f[f.length - 1]];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      delete root.dataset.modal;
      before?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/45 backdrop-blur-[0.375rem]" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="grid min-h-full place-items-center px-4 py-16">
        <div ref={card} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={cn("hv-fade-in relative w-full max-w-[42.25rem] rounded-[1.75rem] bg-white px-6 py-8 outline-none md:rounded-[2.25rem] md:px-10 md:py-12", className)}>
          {onClose && (
            <button
              type="button"
              data-close
              onClick={onClose}
              aria-label="Close"
              className="absolute -top-14 right-0 grid size-12 place-items-center rounded-full bg-white text-ink shadow-sm hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white md:-top-[4.375rem] md:-right-6 md:size-[3.25rem]"
            >
              <X className="size-6" strokeWidth={1.5} />
            </button>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * "I am checking your documents" / "Submitting your application": an illustration, a title with
 * one green word, a line of text and an optional progress bar. Not closable: it waits on real work.
 */
export function WorkingModal({ open, image, title, green, after, text, progress }: { open: boolean; image: string; title: string; green: string; after?: string; text: string; progress?: number | null }) {
  return (
    <Modal open={open} label={`${title} ${green}${after ? ` ${after}` : ""}`} className="max-w-[51.25rem] md:min-h-[40rem]">
      <div className="grid justify-items-center gap-4 text-center md:pt-10" role="status" aria-live="polite">
        <Image src={image} alt="" width={420} height={440} className="h-auto w-[13.75rem] motion-safe:animate-[pulse_2.4s_ease-in-out_infinite] md:w-[26.25rem]" priority />
        <p className="mt-2 text-2xl font-semibold text-ink md:text-[2.25rem]">
          {title} <span className="text-brand">{green}</span>
          {after ? ` ${after}` : ""}
        </p>
        <p className="text-base text-ink md:text-lg">{text}</p>
        {progress !== undefined && progress !== null && (
          <div className="mt-6 h-3 w-full max-w-[38.5rem] overflow-hidden rounded-full bg-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-label="Progress">
            <div className="hv-progress h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(4, Math.min(100, progress))}%` }} />
          </div>
        )}
      </div>
    </Modal>
  );
}
