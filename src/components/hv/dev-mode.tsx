"use client";

/**
 * Dev mode: the switch at the bottom-right of every vendor screen. It only exists while the admin's
 * demo mode is on (`available`, decided on the server; every demo action re-checks it there too).
 * Switching it on shows the demo helpers on each screen (demo accounts, test cases). It is a
 * per-browser preference (localStorage). Turning it off hides the helpers but keeps whatever they
 * filled in: that data lives in the vendor's saved draft, like anything typed by hand.
 */
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const KEY = "hv-dev-mode";
const EVT = "hv-dev-mode-change";
let browserPreference = false;

function read() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return browserPreference;
  }
}
function subscribe(cb: () => void) {
  window.addEventListener(EVT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVT, cb);
    window.removeEventListener("storage", cb);
  };
}
function write(on: boolean) {
  browserPreference = on;
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // private mode: the switch still works for this page view
  }
  window.dispatchEvent(new Event(EVT));
}

type DevMode = { available: boolean; on: boolean; set: (on: boolean) => void };
const Ctx = createContext<DevMode>({ available: false, on: false, set: () => {} });

export function DevModeProvider({ available, children }: { available: boolean; children: ReactNode }) {
  const stored = useSyncExternalStore(subscribe, read, () => false);
  const value: DevMode = { available, on: available && stored, set: write };
  return (
    <Ctx.Provider value={value}>
      {children}
      {/* Phones: room under the page so the small switch never sits on top of content at the end. */}
      {available && <div aria-hidden className="h-14 sm:hidden" />}
      {available && <DevModeSwitch />}
    </Ctx.Provider>
  );
}

export const useDevMode = () => useContext(Ctx);

export function DevOnly({ children }: { children: ReactNode }) {
  return useDevMode().on ? <>{children}</> : null;
}

function DevModeSwitch() {
  const { on, set } = useDevMode();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => set(!on)}
      // Centred in the one-line footer (3.5rem tall, pill 2rem → 0.75rem below), or above a bottom bar.
      style={{ bottom: "calc(var(--hv-bottom-bar, 0px) + var(--hv-pill-gap, 0.75rem))" }}
      className="hv-gradient fixed right-3 z-[60] inline-flex h-9 items-center gap-2 rounded-full pr-2 pl-3.5 text-sm text-[#3F3F3F] shadow-[0_2px_0.625rem_rgba(0,0,0,0.08)] [--hv-pill-gap:0.75rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:right-4 sm:h-8 sm:gap-2 sm:pr-1.5 sm:pl-3.5 sm:text-[max(13px,0.8125rem)] sm:[--hv-pill-gap:0.75rem] md:right-8"
    >
      Dev Mode
      <span aria-hidden className={cn("grid size-5 place-items-center rounded-full bg-white")}>
        <span className={cn("size-3 rounded-full transition-colors", on ? "bg-[#5BE407] ring-2 ring-white" : "bg-white")} />
      </span>
      <span className="sr-only">{on ? "on" : "off"}</span>
    </button>
  );
}

/**
 * Reserve room at the bottom of the viewport (for a fixed bottom bar) so the Dev Mode switch
 * sits above it. Mount it inside the bar.
 */
export function useBottomBarSpace(px: number) {
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--hv-bottom-bar", `${px / 16}rem`); // rem, so it scales with the root size like the bar itself
    return () => {
      root.style.removeProperty("--hv-bottom-bar");
    };
  }, [px]);
}

/** The gradient demo panel: "Demo – fill the typed fields from a test case". Dev mode only. */
export function DemoBox({ title, children, className }: { title: ReactNode; children: ReactNode; className?: string }) {
  if (!useDevMode().on) return null;
  return (
    <section aria-label="Demo tools" className={cn("hv-gradient rounded-[1.75rem] px-5 py-6 md:rounded-[2.25rem] md:px-8 md:py-8", className)}>
      <p className="text-base text-[#3F3F3F] md:text-lg">
        <span className="text-xl font-medium md:text-[1.75rem]">Demo</span>
        <span aria-hidden> – </span>
        <span className="sr-only">: </span>
        {title}
      </p>
      <div className="mt-4 grid gap-3">{children}</div>
    </section>
  );
}

/** The white select used inside demo panels ("Choose test case…"). */
export function DemoSelect({ label, placeholder, options, onChange, disabled, value }: { label: string; placeholder: string; options: { value: string; label: string }[]; onChange: (v: string) => void; disabled?: boolean; value?: string }) {
  return (
    <label className="relative block max-w-[70.625rem]">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        defaultValue={value === undefined ? "" : undefined}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-14 w-full cursor-pointer appearance-none truncate rounded-2xl bg-white pr-12 pl-5 text-base text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60 md:h-16 md:text-lg"
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute top-1/2 right-5 size-6 -translate-y-1/2 text-ink" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="m5 9 7 7 7-7" />
      </svg>
    </label>
  );
}
