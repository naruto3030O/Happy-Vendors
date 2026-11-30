/**
 * Finding construction + vendor-facing message templates (CLAUDE.md Section 10).
 *
 * Vendor messages are built ONLY from templates keyed by check_code — never written by the AI —
 * so there are no hallucinated instructions and no leaked fraud logic. Fraud/blocker-class codes
 * all map to the same generic "our team will contact you" wording; the real reason stays in
 * internal_message, which vendors can't read (RLS: findings are staff-only).
 */
import { DEFAULT_RULES } from "@/lib/config/defaults";
import type { Evidence, Finding, Rules, Severity } from "./types";

export const SLOT_LABELS: Record<string, string> = {
  gst_certificate: "GST certificate",
  pan_card: "PAN card",
  cancelled_cheque: "Cancelled cheque",
  incorporation_certificate: "Incorporation certificate",
  msme_certificate: "MSME certificate",
  other: "Other document",
};

export const FIELD_LABELS: Record<string, string> = {
  legal_name: "Legal name",
  trade_name: "Trade name",
  entity_type: "Business type",
  gstin: "GSTIN",
  pan: "PAN",
  cin_or_llpin: "CIN / LLPIN",
  address_line: "Address",
  city: "City",
  state: "State",
  pincode: "PIN code",
  contact_name: "Contact name",
  contact_email: "Contact email",
  contact_phone: "Contact phone",
  "bank.holder_name": "Account holder name",
  "bank.account_number": "Bank account number",
  "bank.ifsc": "IFSC",
  udyam_number: "Udyam registration number",
  msme_class_claimed: "MSME category",
};

export const GENERIC_BANK = "We couldn't verify your bank details. Our team will contact you.";
export const GENERIC_TAX = "We couldn't verify your tax details. Our team will contact you.";
export const GENERIC = "We couldn't verify some of your details. Our team will contact you.";
const UNDER_REVIEW = ""; // review-only findings: nothing for the vendor to do yet

type Vars = { field?: string; slot?: string; detected?: string; detail?: string };

/** Template per check_code. Returns the exact sentence the vendor sees. */
const TEMPLATES: Record<string, (v: Vars) => string> = {
  // fixable — tell the vendor exactly what to fix
  MISSING_DOCUMENT: (v) => `Please upload your ${lower(SLOT_LABELS[v.slot ?? ""] ?? "document")}.`,
  MISSING_FIELD: (v) => `Please fill in your ${lower(FIELD_LABELS[v.field ?? ""] ?? v.field ?? "details")}.`,
  ILLEGIBLE_DOCUMENT: (v) =>
    `Your ${lower(SLOT_LABELS[v.slot ?? ""] ?? "document")} is hard to read${v.detail ? ` (${v.detail})` : ""}. Please upload a clear, well-lit copy.`,
  WRONG_DOCUMENT_IN_SLOT: (v) =>
    `The file in '${SLOT_LABELS[v.slot ?? ""] ?? v.slot}' looks like ${v.detected ?? "a different document"}. Please upload your ${lower(SLOT_LABELS[v.slot ?? ""] ?? "document")}.`,
  UNKNOWN_DOCUMENT: (v) =>
    `We couldn't recognise the file in '${SLOT_LABELS[v.slot ?? ""] ?? v.slot}'. Please upload your ${lower(SLOT_LABELS[v.slot ?? ""] ?? "document")}.`,
  FORMAT_INVALID: (v) => `${FIELD_LABELS[v.field ?? ""] ?? v.field}: ${v.detail ?? "please check this value."}`,
  FILE_TYPE_INVALID: (v) =>
    `The file in '${SLOT_LABELS[v.slot ?? ""] ?? v.slot}' isn't a PDF, JPG, PNG or HEIC. Please upload one of those.`,
  FILE_TOO_LARGE: (v) => `The file in '${SLOT_LABELS[v.slot ?? ""] ?? v.slot}' is larger than 10 MB. Please upload a smaller copy.`,
  PASSWORD_PROTECTED: (v) =>
    `The file in '${SLOT_LABELS[v.slot ?? ""] ?? v.slot}' is password-protected. Please upload an unlocked copy.`,
  DUPLICATE_FILE: (v) =>
    `The same file was uploaded in more than one place, including '${SLOT_LABELS[v.slot ?? ""] ?? v.slot}'. Please upload the right document there.`,
  DOCUMENT_EXPIRED: (v) => `Your ${lower(SLOT_LABELS[v.slot ?? ""] ?? "document")} has expired. Please upload a current one.`,
  GSTIN_FORM_VS_CERT: () => "The GSTIN you entered doesn't match your GST certificate. Please check and correct it.",
  PAN_FORM_VS_CARD: () => "The PAN you entered doesn't match your PAN card. Please check and correct it.",
  CIN_FORM_VS_CERT: () => "The CIN you entered doesn't match your incorporation certificate. Please check and correct it.",
  ACCOUNT_VS_CHEQUE: () => "The account number you entered doesn't match your cancelled cheque. Please check and correct it.",
  IFSC_VS_CHEQUE: () => "The IFSC you entered doesn't match your cancelled cheque. Please check and correct it.",
  CHEQUE_BANK_VS_IFSC: () => "Your IFSC doesn't match the bank on your cheque.",
  IFSC_NOT_FOUND: () => "We couldn't find that IFSC. Please check it against your cheque or bank statement.",
  DUPLICATE_APPLICATION: () =>
    "An application for this GSTIN already exists. If this is your company, sign in with the email you applied with to continue that application, or contact support. If you typed the GSTIN wrongly, correct it here.",
  UDYAM_FORM_VS_CERT: () => "The Udyam registration number you entered doesn't match your Udyam certificate. Please check and correct it.",
  // blocker / fraud-class — never explain the real reason
  PAN_GSTIN_MISMATCH: () => GENERIC_TAX,
  GSTIN_INACTIVE: () => "Your GST registration shows as inactive.",
  BANK_NAME_FAIL: () => GENERIC_BANK,
  DUPLICATE_BANK_ACCOUNT: () => GENERIC_BANK,
  IMPERSONATION: () => GENERIC,
  PROMPT_INJECTION_WITH_MISMATCH: () => GENERIC,
};

/** Codes whose vendor message must stay generic whatever their configured severity. */
export const FRAUD_CODES = new Set([
  "PAN_GSTIN_MISMATCH",
  "BANK_NAME_FAIL",
  "BANK_NAME_REVIEW",
  "DUPLICATE_BANK_ACCOUNT",
  "DUPLICATE_BANK_ACCOUNT_IN_PROGRESS",
  "IMPERSONATION",
  "BRAND_NAME_USE",
  "PROMPT_INJECTION",
  "PROMPT_INJECTION_WITH_MISMATCH",
  "ACCOUNT_HOLDER_VS_CHEQUE",
]);

/** Lowercase the first letter for mid-sentence use, but keep acronyms ("GST certificate", "PAN card"). */
function lower(s: string) {
  return /^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

/** Configured severity: admin override (rules_config) → code default → "review" (fail safe). */
export function severityFor(code: string, rules?: Rules): Severity {
  const configured = (rules?.severity as Record<string, Severity> | undefined)?.[code];
  const fallback = (DEFAULT_RULES.severity as Record<string, Severity>)[code];
  return configured ?? fallback ?? "review";
}

export function vendorMessageFor(code: string, severity: Severity, vars: Vars = {}): string {
  // Fraud-class signals: say nothing while a human is still looking (E2b "nothing yet");
  // once it's a blocker, only the generic wording — never the reason.
  if (FRAUD_CODES.has(code)) {
    if (severity === "info" || severity === "review") return "";
    return TEMPLATES[code]?.(vars) ?? GENERIC;
  }
  const t = TEMPLATES[code];
  if (t) return t(vars);
  if (severity === "fixable") return "Please review the highlighted details and resubmit.";
  return UNDER_REVIEW;
}

export function makeFinding(
  rules: Rules,
  stageKey: string,
  code: string,
  opts: {
    internal: string;
    field?: string | null;
    expected?: string | null;
    actual?: string | null;
    evidence?: Evidence | null;
    vars?: Vars;
    severity?: Severity;
  },
): Finding {
  const severity = opts.severity ?? severityFor(code, rules);
  return {
    stage_key: stageKey,
    check_code: code,
    severity,
    field: opts.field ?? null,
    expected: opts.expected ?? null,
    actual: opts.actual ?? null,
    evidence: opts.evidence ?? null,
    internal_message: opts.internal,
    vendor_message: vendorMessageFor(code, severity, { field: opts.field ?? undefined, ...opts.vars }),
  };
}
