/**
 * Where a fixable finding's "Fix" button goes (pure; used by the pipeline, fixScope and the portal).
 *
 *  - Document problems (missing, blurry, wrong file, locked PDF…) → upload that document.
 *  - Typed-value problems (a field that's wrong, or differs from a document) → that field's editor
 *    first. When a document was the evidence (e.g. the account number vs the cheque), replacing that
 *    document is offered as a secondary option, because either side may be the wrong one.
 */
import { FIELD_LABELS, SLOT_LABELS } from "./findings";

export type FixTarget = { kind: "field"; key: string } | { kind: "slot"; slot: string };
export type FixRoute = { primary: FixTarget | null; secondary: FixTarget | null };

/** Findings about a document itself: the only fix is a new file. */
export const DOCUMENT_CODES = new Set([
  "MISSING_DOCUMENT",
  "ILLEGIBLE_DOCUMENT",
  "WRONG_DOCUMENT_IN_SLOT",
  "UNKNOWN_DOCUMENT",
  "FILE_TYPE_INVALID",
  "FILE_TOO_LARGE",
  "PASSWORD_PROTECTED",
  "DUPLICATE_FILE",
  "DOCUMENT_EXPIRED",
  "CHEQUE_NOT_MARKED_CANCELLED",
  "PAGES_TRUNCATED",
]);

export function fixRoute(f: { check_code: string; field?: string | null; slot?: string | null }): FixRoute {
  const slot = f.slot ?? (f.check_code === "MISSING_DOCUMENT" ? (f.field ?? null) : null);
  const field = f.check_code === "MISSING_DOCUMENT" ? null : (f.field ?? null);
  if (DOCUMENT_CODES.has(f.check_code) || !field) return { primary: slot ? { kind: "slot", slot } : field ? { kind: "field", key: field } : null, secondary: null };
  return { primary: { kind: "field", key: field }, secondary: slot ? { kind: "slot", slot } : null };
}

export const fixTargetId = (t: FixTarget) => (t.kind === "field" ? t.key : `doc:${t.slot}`);

const SHORT_FIELD: Record<string, string> = { "bank.account_number": "account number", "bank.holder_name": "account holder name" };
const SHORT_SLOT: Record<string, string> = { cancelled_cheque: "cheque", msme_certificate: "Udyam certificate" };
const fieldName = (k: string) => SHORT_FIELD[k] ?? lowerFirst(FIELD_LABELS[k] ?? k);
const slotName = (s: string) => SHORT_SLOT[s] ?? lowerFirst(SLOT_LABELS[s] ?? "document");
function lowerFirst(s: string) {
  return /^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

/** The item's name on the vendor's list: what to do, not "Fix item 2". */
export function fixActionLabel(code: string, route: FixRoute): string {
  if (code === "DUPLICATE_APPLICATION") return "Get help with an existing GSTIN";
  const t = route.primary;
  if (!t) return "Our team will contact you";
  if (t.kind === "slot") {
    const s = slotName(t.slot);
    if (code === "ILLEGIBLE_DOCUMENT") return `Upload a clear ${s}`;
    if (code === "MISSING_DOCUMENT") return `Upload your ${s}`;
    if (code === "WRONG_DOCUMENT_IN_SLOT" || code === "UNKNOWN_DOCUMENT") return `Upload the right ${s}`;
    if (code === "DOCUMENT_EXPIRED") return `Upload a current ${s}`;
    if (code === "PASSWORD_PROTECTED") return `Upload an unlocked ${s}`;
    return `Replace your ${s}`;
  }
  const f = fieldName(t.key);
  if (code === "MISSING_FIELD") return `Fill in your ${f}`;
  return `Correct ${f}`;
}

/** The secondary option's button text, e.g. "Or replace the cheque". */
export function secondaryLabel(t: FixTarget): string {
  return t.kind === "slot" ? `Or replace the ${slotName(t.slot)}` : `Or correct the ${fieldName(t.key)}`;
}
