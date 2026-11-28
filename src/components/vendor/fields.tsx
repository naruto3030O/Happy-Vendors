"use client";

/**
 * Form fields for the vendor wizard and the fix page (Section 16 "Typing tax and bank fields").
 * Plain styling (Phase 8 is design); behaviour is the point here.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  detectConfusables,
  formatGstinForDisplay,
  formatIndianMobile,
  gstinHints,
  IFSC_PATTERN,
  PAN_HOLDER_TYPES,
  PAN_PATTERN,
  sanitizeId,
  type Confusable,
} from "@/lib/validators";
import type { FieldIssue } from "@/lib/vendor/form";

export const fieldId = (key: string) => `f-${key.replace(/\./g, "-")}`;

/** Label, input, then (in this order) error, warning, hint, and the "filled from your document" mark. */
export function Field({
  name,
  label,
  required,
  issue,
  hint,
  source,
  onConfirmSource,
  children,
}: {
  name: string;
  label: string;
  required?: boolean;
  issue?: FieldIssue;
  hint?: ReactNode;
  source?: string | null;
  onConfirmSource?: () => void;
  children: ReactNode;
}) {
  const id = fieldId(name);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? <span aria-hidden className="text-destructive"> *</span> : <span className="font-normal text-muted-foreground"> (optional)</span>}
      </Label>
      {children}
      <div id={`${id}-msg`} className="grid gap-0.5 text-sm" aria-live="polite">
        {issue?.error && <p className="text-destructive">✖ {issue.error}</p>}
        {issue?.warning && <p className="text-amber-700 dark:text-amber-400">▲ {issue.warning}</p>}
        {(issue?.hint || hint) && <div className="text-muted-foreground">{issue?.hint ?? hint}</div>}
        {source && (
          <p className="text-sky-700 dark:text-sky-400">
            ✦ Filled from your {source} — please confirm.{" "}
            {onConfirmSource && (
              <button type="button" className="underline" onClick={onConfirmSource}>
                Looks right
              </button>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

type InputProps = {
  name: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  disabled?: boolean;
};

function aria(name: string, invalid?: boolean) {
  return { id: fieldId(name), "aria-invalid": invalid || undefined, "aria-describedby": `${fieldId(name)}-msg` };
}

export function TextInput({ name, value, onChange, invalid, disabled, ...rest }: InputProps & { type?: string; autoComplete?: string; inputMode?: "text" | "email" | "url" | "numeric"; placeholder?: string; list?: string }) {
  return <Input {...aria(name, invalid)} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

export function SelectInput({ name, value, onChange, invalid, disabled, options, placeholder }: InputProps & { options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <select
      {...aria(name, invalid)}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none aria-invalid:border-destructive"
    >
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Suggest O→0 / I→1 style fixes with a one-click apply (Section 16 "confusable characters"). */
function ConfusableHints({ found, onApply }: { found: Confusable[]; onApply: () => void }) {
  if (!found.length) return null;
  return (
    <p className="text-amber-700 dark:text-amber-400">
      ▲ {found.map((c) => c.message).join(" ")}{" "}
      <button type="button" className="underline" onClick={onApply}>
        Fix {found.length === 1 ? "it" : "them"}
      </button>
    </p>
  );
}

function applyFixes(v: string, found: Confusable[]) {
  const chars = v.split("");
  for (const c of found) chars[c.index] = c.suggestion;
  return chars.join("");
}

/**
 * Keep the caret on the same character when the displayed value gains/loses hyphens
 * (GSTIN is shown as 27-AAPFU0939F-1ZV but stored without them).
 */
function useFormattedCaret(ref: React.RefObject<HTMLInputElement | null>) {
  const pending = useRef<number | null>(null);
  useEffect(() => {
    if (pending.current === null || !ref.current) return;
    const el = ref.current;
    let seen = 0;
    let pos = 0;
    while (pos < el.value.length && seen < pending.current) {
      if (/[A-Z0-9]/i.test(el.value[pos])) seen++;
      pos++;
    }
    el.setSelectionRange(pos, pos);
    pending.current = null;
  });
  return (el: HTMLInputElement) => {
    const before = el.value.slice(0, el.selectionStart ?? el.value.length);
    pending.current = sanitizeId(before).length;
  };
}

export function GstinInput({ name, value, onChange, invalid, disabled }: InputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const remember = useFormattedCaret(ref);
  const h = gstinHints(value);
  return (
    <>
      <Input
        ref={ref}
        {...aria(name, invalid)}
        value={formatGstinForDisplay(value)}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="27-AAPFU0939F-1ZV"
        className="font-mono tracking-wider"
        onChange={(e) => {
          remember(e.target);
          onChange(sanitizeId(e.target.value).slice(0, 15));
        }}
        onPaste={(e) => {
          e.preventDefault();
          onChange(sanitizeId(e.clipboardData.getData("text")).slice(0, 15));
        }}
      />
      <div className="flex flex-wrap gap-x-4 text-xs text-muted-foreground" aria-live="polite">
        <span>{h.length}/15</span>
        {h.stateName && <span>State: {h.stateName}</span>}
        {h.pan && <span>PAN detected: <span className="font-mono">{h.pan}</span></span>}
        {h.checksum === "valid" && <span className="text-emerald-700 dark:text-emerald-400">✔ Checksum OK</span>}
      </div>
      <ConfusableHints found={h.confusables} onApply={() => onChange(applyFixes(sanitizeId(value), h.confusables))} />
    </>
  );
}

export function PanInput({ name, value, onChange, invalid, disabled }: InputProps) {
  const v = sanitizeId(value);
  const holder = v.length >= 4 ? PAN_HOLDER_TYPES[v[3] as keyof typeof PAN_HOLDER_TYPES] : undefined;
  const found = detectConfusables(v, PAN_PATTERN);
  return (
    <>
      <Input
        {...aria(name, invalid)}
        value={v}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="AAPFU0939F"
        className="font-mono tracking-wider"
        onChange={(e) => onChange(sanitizeId(e.target.value).slice(0, 10))}
      />
      {holder && <p className="text-xs text-muted-foreground">Holder type (4th character “{v[3]}”): {holder}</p>}
      <ConfusableHints found={found} onApply={() => onChange(applyFixes(v, found))} />
    </>
  );
}

type IfscState = { status: "idle" | "loading" | "found" | "not_found" | "unavailable"; bank?: string; branch?: string };

/** On 11 characters, look up bank + branch and ask the vendor to confirm it (Section 16). */
export function IfscInput({ name, value, onChange, invalid, disabled, confirmed, onConfirm, chequeBank, onFound }: InputProps & { confirmed: boolean; onConfirm: (yes: boolean) => void; chequeBank?: string | null; onFound?: (found: boolean) => void }) {
  const v = sanitizeId(value);
  const [result, setResult] = useState<IfscState & { code: string }>({ code: "", status: "idle" });
  const found = detectConfusables(v, IFSC_PATTERN);
  const lookable = v.length === 11 && !found.length;
  // The result belongs to one code; while a new code is being looked up we show "loading".
  const s: IfscState = !lookable ? { status: "idle" } : result.code === v ? result : { status: "loading" };
  useEffect(() => {
    if (!lookable) return;
    let live = true;
    fetch(`/api/lookup/ifsc/${v}`)
      .then((r) => r.json())
      .then((j) => live && setResult(j.status === "found" ? { code: v, status: "found", bank: j.bank, branch: j.branch } : { code: v, status: j.status === "not_found" ? "not_found" : "unavailable" }))
      .catch(() => live && setResult({ code: v, status: "unavailable" }));
    return () => {
      live = false;
    };
  }, [v, lookable]);
  const cb = useId();
  useEffect(() => {
    if (s.status !== "loading") onFound?.(s.status === "found");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.status]);
  return (
    <>
      <Input
        {...aria(name, invalid)}
        value={v}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="HDFC0000123"
        className="font-mono tracking-wider"
        onChange={(e) => onChange(sanitizeId(e.target.value).slice(0, 11))}
      />
      <ConfusableHints found={found} onApply={() => onChange(applyFixes(v, found))} />
      <div className="text-sm" aria-live="polite">
        {s.status === "loading" && <p className="text-muted-foreground">Looking up your bank…</p>}
        {s.status === "found" && (
          <div className="grid gap-1 rounded-md border p-2">
            <p>
              <strong>{s.bank}</strong>, {s.branch}
            </p>
            {chequeBank && <p className="text-xs text-muted-foreground">Your cheque says: {chequeBank}</p>}
            <label htmlFor={cb} className="flex items-center gap-2">
              <input id={cb} type="checkbox" checked={confirmed} disabled={disabled} onChange={(e) => onConfirm(e.target.checked)} />
              Yes, this is my bank and branch
            </label>
          </div>
        )}
        {s.status === "not_found" && <p className="text-amber-700 dark:text-amber-400">▲ We couldn&apos;t find this IFSC. Please check it against your cheque.</p>}
        {s.status === "unavailable" && <p className="text-muted-foreground">We couldn&apos;t look up the bank right now — we&apos;ll check it after you submit.</p>}
      </div>
    </>
  );
}

/**
 * Account number typed twice (Section 9.4 / 16): digits only, numeric keyboard, masked after blur
 * with a Show toggle, paste blocked on the confirm field. Once saved, only the last 4 are shown.
 */
export function AccountInputs({
  number,
  confirm,
  onNumber,
  onConfirm,
  savedLast4,
  issue,
  disabled,
  chequeLast4,
}: {
  number: string;
  confirm: string;
  onNumber: (v: string) => void;
  onConfirm: (v: string) => void;
  savedLast4: string | null;
  issue?: FieldIssue;
  disabled?: boolean;
  chequeLast4?: string | null;
}) {
  const [show, setShow] = useState(false);
  const [focus, setFocus] = useState<"a" | "b" | null>(null);
  const [pasteNote, setPasteNote] = useState(false);
  // "Change" opens the inputs for THIS saved number; once a new number is saved they close again.
  const [editingFor, setEditingFor] = useState<string | null | undefined>(undefined);
  const editing = editingFor !== undefined && editingFor === savedLast4;
  const setEditing = (on: boolean) => setEditingFor(on ? savedLast4 : undefined);
  const id = fieldId("bank.account_number");
  const digits = (s: string) => s.replace(/\D/g, "").slice(0, 18);

  if (savedLast4 && !editing && !number && !confirm) {
    return (
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Account number</Label>
        <div className="flex items-center gap-3 rounded-md border p-2 text-sm">
          <span id={id} className="font-mono">•••• {savedLast4}</span>
          <span className="text-emerald-700 dark:text-emerald-400">✔ Saved securely</span>
          {!disabled && (
            <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => setEditing(true)}>
              Change
            </Button>
          )}
        </div>
        {chequeLast4 && chequeLast4 !== savedLast4 && <p className="text-sm text-amber-700 dark:text-amber-400">▲ Your cheque shows an account ending {chequeLast4}. Please check.</p>}
      </div>
    );
  }
  const masked = (which: "a" | "b") => !show && focus !== which;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid gap-1.5">
        <Label htmlFor={id}>
          Account number<span aria-hidden className="text-destructive"> *</span>
        </Label>
        <Input
          id={id}
          type={masked("a") ? "password" : "text"}
          inputMode="numeric"
          autoComplete="off"
          value={number}
          disabled={disabled}
          aria-invalid={!!issue?.error || undefined}
          aria-describedby={`${id}-msg`}
          onFocus={() => setFocus("a")}
          onBlur={() => setFocus(null)}
          onChange={(e) => onNumber(digits(e.target.value))}
          className="font-mono"
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-confirm`}>
          Type it again<span aria-hidden className="text-destructive"> *</span>
        </Label>
        <Input
          id={`${id}-confirm`}
          type={masked("b") ? "password" : "text"}
          inputMode="numeric"
          autoComplete="off"
          value={confirm}
          disabled={disabled}
          aria-describedby={`${id}-msg`}
          onFocus={() => setFocus("b")}
          onBlur={() => setFocus(null)}
          onPaste={(e) => {
            e.preventDefault();
            setPasteNote(true);
          }}
          onChange={(e) => onConfirm(digits(e.target.value))}
          className="font-mono"
        />
      </div>
      <div id={`${id}-msg`} className="grid gap-1 text-sm sm:col-span-2" aria-live="polite">
        <label className="flex items-center gap-2 text-muted-foreground">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show numbers
        </label>
        {pasteNote && <p className="text-muted-foreground">Please type the number again rather than pasting it — that&apos;s how we catch typos.</p>}
        {issue?.error && (number || confirm) && <p className="text-destructive">✖ {issue.error}</p>}
        {chequeLast4 && number.length >= 4 && number.slice(-4) !== chequeLast4 && <p className="text-amber-700 dark:text-amber-400">▲ Your cheque shows an account ending {chequeLast4}. Please check.</p>}
        {savedLast4 && (
          <button type="button" className="justify-self-start text-muted-foreground underline" onClick={() => { onNumber(""); onConfirm(""); setEditing(false); }}>
            Keep the saved account ending {savedLast4}
          </button>
        )}
      </div>
    </div>
  );
}

/** "+91" fixed prefix, shown as 98765 43210 (Section 16). Landlines with STD code still allowed. */
export function PhoneInput({ name, value, onChange, invalid, disabled }: InputProps) {
  return (
    <div className="flex">
      <span className="inline-flex items-center rounded-l-md border border-r-0 bg-muted px-3 text-sm text-muted-foreground">+91</span>
      <Input
        {...aria(name, invalid)}
        className="rounded-l-none"
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        placeholder="98765 43210"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const raw = e.target.value.replace(/[^\d\s+-]/g, "");
          const d = raw.replace(/\D/g, "");
          onChange(d.length === 10 && /^[6-9]/.test(d) ? formatIndianMobile(d) : raw.slice(0, 16));
        }}
      />
    </div>
  );
}

/** 6 digits; on a full PIN, look up city/state and fill them if empty (the wizard decides). */
export function PincodeInput({ name, value, onChange, invalid, disabled, onLookup }: InputProps & { onLookup: (r: { city: string; state: string } | null) => void }) {
  const v = value.replace(/\D/g, "").slice(0, 6);
  const [note, setNote] = useState<string | null>(null);
  const last = useRef<string>("");
  useEffect(() => {
    if (v.length !== 6 || v === last.current) return;
    last.current = v;
    let live = true;
    fetch(`/api/lookup/pincode/${v}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        if (j.status === "found") {
          setNote(`${j.city}, ${j.state}`);
          onLookup({ city: j.city, state: j.state });
        } else {
          setNote(null);
          onLookup(null);
        }
      })
      .catch(() => live && setNote(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
  return (
    <>
      <Input {...aria(name, invalid)} inputMode="numeric" autoComplete="postal-code" placeholder="110001" value={v} disabled={disabled} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      {note && <p className="text-xs text-muted-foreground">PIN code area: {note}</p>}
    </>
  );
}
