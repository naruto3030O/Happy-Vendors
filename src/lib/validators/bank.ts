/**
 * IFSC (Section 9.3) and bank account number (Section 9.4).
 * Live IFSC → bank/branch lookup (Razorpay + fallback JSON) arrives with the pipeline in Phase 3;
 * the table below only names the bank from the 4-letter code, offline.
 */
import { detectConfusables, digitsOnly, IFSC_PATTERN, sanitizeId, type Confusable } from "./input-helpers";
import { fail, pass, type ValidationResult } from "./result";

export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** Common bank codes (first 4 chars of IFSC). Not exhaustive; unknown codes are still valid. */
export const BANK_CODES: Record<string, string> = {
  SBIN: "State Bank of India",
  HDFC: "HDFC Bank",
  ICIC: "ICICI Bank",
  UTIB: "Axis Bank",
  KKBK: "Kotak Mahindra Bank",
  PUNB: "Punjab National Bank",
  BARB: "Bank of Baroda",
  CNRB: "Canara Bank",
  UBIN: "Union Bank of India",
  BKID: "Bank of India",
  IDIB: "Indian Bank",
  IOBA: "Indian Overseas Bank",
  CBIN: "Central Bank of India",
  MAHB: "Bank of Maharashtra",
  UCBA: "UCO Bank",
  PSIB: "Punjab & Sind Bank",
  YESB: "Yes Bank",
  INDB: "IndusInd Bank",
  IDFB: "IDFC FIRST Bank",
  FDRL: "Federal Bank",
  KARB: "Karnataka Bank",
  SIBL: "South Indian Bank",
  RATN: "RBL Bank",
  AUBL: "AU Small Finance Bank",
  BDBL: "Bandhan Bank",
  CIUB: "City Union Bank",
  KVBL: "Karur Vysya Bank",
  TMBL: "Tamilnad Mercantile Bank",
  DBSS: "DBS Bank India",
  HSBC: "HSBC",
  SCBL: "Standard Chartered Bank",
  CITI: "Citibank",
};

export type IfscDetails = {
  input: string;
  normalized: string;
  bankCode?: string;
  branchCode?: string;
  bankName?: string;
  confusables?: Confusable[];
};

export function validateIfsc(raw: string | null | undefined): ValidationResult<IfscDetails> {
  const normalized = sanitizeId(raw);
  const details: IfscDetails = { input: raw ?? "", normalized };

  if (!normalized) return fail("IFSC_REQUIRED", "Enter your bank's 11-character IFSC.", details);
  if (normalized.length !== 11) {
    return fail("IFSC_LENGTH", `An IFSC has 11 characters; this has ${normalized.length}.`, details);
  }
  if (!IFSC_REGEX.test(normalized)) {
    const confusables = detectConfusables(normalized, IFSC_PATTERN);
    details.confusables = confusables;
    const hint = confusables[0] ? ` ${confusables[0].message}` : "";
    return fail("IFSC_FORMAT", `An IFSC is 4 letters, then 0 (zero), then 6 letters or digits (e.g. HDFC0000123).${hint}`, details);
  }

  details.bankCode = normalized.slice(0, 4);
  details.branchCode = normalized.slice(5);
  details.bankName = BANK_CODES[details.bankCode];
  return pass("IFSC_OK", details.bankName ? `Valid IFSC · ${details.bankName}.` : "Valid IFSC format.", details);
}

/** Bank name for a 4-letter code, if known. */
export function bankNameForIfsc(ifsc: string | null | undefined): string | undefined {
  return BANK_CODES[sanitizeId(ifsc).slice(0, 4)];
}

export type AccountDetails = {
  normalized: string;
  length: number;
  last4?: string;
  masked?: string;
};

/** Mask for display: "•••• 4821". */
export function maskAccountNumber(raw: string | null | undefined): string {
  const d = digitsOnly(raw);
  return d.length >= 4 ? `•••• ${d.slice(-4)}` : "••••";
}

/**
 * Account number: digits only, 9–18 long. When `confirm` is passed (the vendor types it twice),
 * both must match. Spaces/hyphens are stripped; any other non-digit is an error, not silently dropped.
 */
export function validateAccountNumber(
  raw: string | null | undefined,
  confirm?: string | null,
): ValidationResult<AccountDetails> {
  const compact = (raw ?? "").replace(/[\s-]+/g, "");
  const details: AccountDetails = { normalized: compact, length: compact.length };

  if (!compact) return fail("ACCOUNT_REQUIRED", "Enter your bank account number.", details);
  if (!/^\d+$/.test(compact)) return fail("ACCOUNT_FORMAT", "Account numbers contain digits only.", details);
  if (compact.length < 9 || compact.length > 18) {
    return fail("ACCOUNT_LENGTH", `Account numbers are 9 to 18 digits; this has ${compact.length}.`, details);
  }
  details.last4 = compact.slice(-4);
  details.masked = maskAccountNumber(compact);

  if (confirm !== undefined) {
    const c = (confirm ?? "").replace(/[\s-]+/g, "");
    if (c !== compact) return fail("ACCOUNT_CONFIRM_MISMATCH", "The two account numbers don't match.", details);
  }
  return pass("ACCOUNT_OK", "Valid account number.", details);
}
