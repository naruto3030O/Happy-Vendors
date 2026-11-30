"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { HeaderRule, Logo } from "./brand";
import { Modal } from "./modal";
import { DemoVendorAccounts, SupplierSignIn } from "./supplier-sign-in";
import { btn } from "./ui";

const SLIDES = [
  { src: "/brand/robot-handoff.webp", caption: "Hand your documents to our AI", w: 899, h: 1000 },
  { src: "/brand/robot-reading.webp", caption: "Every detail checked in seconds", w: 970, h: 1000 },
  { src: "/brand/robot-checklist.webp", caption: "Missing something? We’ll show you exactly what", w: 975, h: 1000 },
  { src: "/brand/handshake.webp", caption: "Verified, and welcome aboard!", w: 779, h: 1000 },
];

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#need", label: "What you’ll need" },
  { href: "#faqs", label: "FAQs" },
  { href: "#help", label: "Help" },
];

/** Header + hero for the supplier landing page; owns the sign-in modal. */
export function LandingHero({ next, banner, openSignIn }: { next?: string; banner: { tone: "info" | "warn" | "error"; text: string } | null; openSignIn: boolean }) {
  const [open, setOpen] = useState(openSignIn);
  return (
    <>
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm supports-[backdrop-filter]:bg-white/85">
        <div className="mx-auto flex h-16 w-full max-w-[1776px] items-center gap-6 px-4 md:px-[72px]">
          <Logo />
          <nav aria-label="Main" className="mx-auto hidden items-center gap-10 text-base text-soft lg:flex xl:gap-16">
            {NAV.map((n) => (
              <a key={n.href} href={n.href} className="hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">
                {n.label}
              </a>
            ))}
          </nav>
          <button type="button" onClick={() => setOpen(true)} className={btn("dark", "sm", "ml-auto px-6 text-base lg:ml-0")}>
            Sign in
          </button>
        </div>
        <div className="mx-auto max-w-[1776px] px-4 md:px-[72px]">
          <HeaderRule />
        </div>
      </header>

      <section className="mx-auto grid w-full max-w-[1776px] items-center gap-10 px-4 pt-10 pb-16 md:px-[72px] lg:min-h-[calc(100vh-200px)] lg:grid-cols-[1.15fr_1fr] lg:pt-16">
        <div className="lg:pl-12">
          <h1 className="text-[40px] leading-[1.15] font-semibold tracking-tight text-ink sm:text-5xl xl:text-[64px]">
            <span aria-hidden>“ </span>Your fast lane to becoming a <span className="text-brand">supplier</span>
            <span aria-hidden> ”</span>
          </h1>
          <p className="mt-8 max-w-[860px] text-lg text-ink md:text-[22px] md:leading-relaxed">
            Upload your GST, PAN and bank documents once. Automated checks usually take under a minute. Our team confirms the result, and if anything’s missing, we tell you exactly what to fix. No endless emails, no guessing.
          </p>
          <button type="button" onClick={() => setOpen(true)} className={btn("dark", "md", "mt-8 px-9 text-lg md:text-xl")}>
            Let’s Start
          </button>
        </div>
        <Carousel />
      </section>

      <Modal open={open} onClose={() => setOpen(false)} label="Sign in">
        <SupplierSignIn next={next} banner={banner} />
      </Modal>
      <DemoVendorAccounts next={next} />
    </>
  );
}

function Carousel() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((x) => (x + 1) % SLIDES.length), 4500);
    return () => clearInterval(t);
  }, [paused]);
  return (
    <div className="grid justify-items-center" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <div className="relative aspect-square w-full max-w-[640px]">
        <svg aria-hidden viewBox="0 0 640 640" className="absolute inset-0 size-full">
          <rect x="105" y="105" width="430" height="430" rx="120" transform="rotate(-35 320 320)" fill="#C6EBB0" />
        </svg>
        {SLIDES.map((s, n) => (
          <Image
            key={s.src}
            src={s.src}
            alt=""
            width={s.w}
            height={s.h}
            priority={n === 0}
            className={`absolute inset-0 m-auto h-[92%] w-auto object-contain transition-opacity duration-700 ${n === i ? "opacity-100" : "opacity-0"}`}
          />
        ))}
      </div>
      <div className="mt-4 flex gap-3" role="tablist" aria-label="Slides">
        {SLIDES.map((s, n) => (
          <button
            key={s.src}
            type="button"
            role="tab"
            aria-selected={n === i}
            aria-label={s.caption}
            onClick={() => setI(n)}
            className={`size-8 rounded-full border border-brand transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${n === i ? "bg-brand" : "bg-white"}`}
          />
        ))}
      </div>
      <p className="mt-4 min-h-[2lh] max-w-[520px] text-center text-xl text-ink md:text-[28px]" aria-live="polite">
        {SLIDES[i].caption}
      </p>
    </div>
  );
}

export function LandingHelp() {
  return (
    <section id="help" aria-labelledby="help-h" className="scroll-mt-28">
      <h2 id="help-h" className="text-2xl font-semibold text-ink md:text-[30px]">Help</h2>
      <p className="mt-2 max-w-4xl text-base text-ink md:text-xl">
        Stuck on a step? Reply to any email from us, or sign in and open <span className="font-medium">Help</span> — your application stays saved while you sort it out. Employees of our company use <Link href="/staff" className="font-medium text-link underline underline-offset-4">staff sign in</Link>.
      </p>
    </section>
  );
}
