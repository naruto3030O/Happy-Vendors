/**
 * Pincode (+ state plausibility), Indian phone, email (+ free-mail check) — CLAUDE.md Section 9.7
 */
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { digitsOnly, formatIndianMobile } from "./input-helpers";
import { fail, pass, type ValidationResult } from "./result";
import { findState } from "./states";

// ───────────────────────────────────────────────────────────── pincode

export function validatePincode(raw: string | null | undefined): ValidationResult<{ normalized: string }> {
  const normalized = (raw ?? "").replace(/\s+/g, "");
  const details = { normalized };
  if (!normalized) return fail("PINCODE_REQUIRED", "Enter your 6-digit PIN code.", details);
  if (!/^\d+$/.test(normalized)) return fail("PINCODE_FORMAT", "A PIN code contains digits only.", details);
  if (normalized.length !== 6) return fail("PINCODE_LENGTH", `A PIN code has 6 digits; this has ${normalized.length}.`, details);
  if (normalized[0] === "0") return fail("PINCODE_FORMAT", "A PIN code can't start with 0.", details);
  return pass("PINCODE_OK", "Valid PIN code.", details);
}

/**
 * Warning (info severity): does the PIN code's first digit fit the state's postal zone?
 * PINs starting with 9 are Army Post Office codes and fit any state.
 */
export function checkPincodeState(
  pincode: string | null | undefined,
  state: string | null | undefined,
): ValidationResult<{ pincode: string; stateName?: string; allowedFirstDigits?: number[] }> {
  const p = validatePincode(pincode);
  const s = findState(state);
  const details = { pincode: p.details.normalized, stateName: s?.name, allowedFirstDigits: s?.pinFirst };
  if (!p.ok) return fail(p.code, p.message, details);
  if (!s) return fail("STATE_UNKNOWN", "We couldn't recognise the state.", details);
  const first = Number(p.details.normalized[0]);
  if (first === 9 || s.pinFirst.includes(first)) return pass("PINCODE_STATE_OK", "PIN code fits the state.", details);
  return fail(
    "PINCODE_STATE_WARNING",
    `PIN codes in ${s.name} usually start with ${s.pinFirst.join(" or ")}. Please check the PIN code and state.`,
    details,
  );
}

// ───────────────────────────────────────────────────────────── phone

export type PhoneDetails = { normalized?: string; kind?: "mobile" | "landline"; display?: string; digits: string };

/**
 * Indian phone: 10-digit mobile starting 6-9, or a landline with STD code
 * (10 digits incl. STD, optionally written with a leading 0). Accepts +91 / 91 / 0 prefixes.
 * Normalized to E.164: +91XXXXXXXXXX.
 *
 * `kind` is a best-effort label: a 10-digit number starting 6-9 is reported as mobile, but some
 * landline STD codes also start 6-8 (e.g. 80 Bengaluru, 79 Ahmedabad), so "8041234567" can't be
 * told apart from a mobile. Validity doesn't depend on the label.
 */
export function validatePhone(raw: string | null | undefined): ValidationResult<PhoneDetails> {
  const trimmed = (raw ?? "").trim();
  let d = digitsOnly(trimmed);
  const details: PhoneDetails = { digits: d };
  if (!d) return fail("PHONE_REQUIRED", "Enter a phone number.", details);
  if (/[^\d\s()+\-.]/.test(trimmed)) return fail("PHONE_FORMAT", "Phone numbers contain digits only.", details);

  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);

  if (d.length !== 10) return fail("PHONE_LENGTH", "Enter a 10-digit mobile number, or a landline with its STD code.", details);

  if (/^[6-9]/.test(d)) {
    Object.assign(details, { normalized: `+91${d}`, kind: "mobile", display: `+91 ${formatIndianMobile(d)}` });
    return pass("PHONE_OK", "Valid mobile number.", details);
  }
  if (/^[1-5]/.test(d)) {
    Object.assign(details, { normalized: `+91${d}`, kind: "landline", display: `+91 ${d}` });
    return pass("PHONE_OK", "Valid landline number.", details);
  }
  return fail("PHONE_FORMAT", "This doesn't look like an Indian phone number. Please check it.", details);
}

// ───────────────────────────────────────────────────────────── email

const EMAIL_REGEX = /^[A-Z0-9._%+'-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)*\.[A-Z]{2,}$/i;

export type EmailDetails = { normalized: string; domain?: string; isFreeMail?: boolean };

export function validateEmail(
  raw: string | null | undefined,
  freeMailDomains: readonly string[] = DEFAULT_RULES.free_mail_domains,
): ValidationResult<EmailDetails> {
  const normalized = (raw ?? "").trim().toLowerCase();
  const details: EmailDetails = { normalized };
  if (!normalized) return fail("EMAIL_REQUIRED", "Enter an email address.", details);
  if (normalized.length > 254 || !EMAIL_REGEX.test(normalized) || normalized.includes("..")) {
    return fail("EMAIL_FORMAT", "This doesn't look like a valid email address.", details);
  }
  details.domain = normalized.split("@")[1];
  details.isFreeMail = freeMailDomains.includes(details.domain);
  return pass("EMAIL_OK", "Valid email address.", details);
}

/**
 * Review-level check (Section 9.7): vendors claiming large/strategic status should not use
 * a free-mail domain (gmail, yahoo, outlook…). Small vendors on free mail are fine.
 */
export function checkBusinessEmail(
  raw: string | null | undefined,
  opts: { isLargeOrStrategic: boolean; freeMailDomains?: readonly string[] },
): ValidationResult<EmailDetails> {
  const r = validateEmail(raw, opts.freeMailDomains);
  if (!r.ok) return r;
  if (opts.isLargeOrStrategic && r.details.isFreeMail) {
    return fail(
      "EMAIL_FREE_MAIL_LARGE_VENDOR",
      `A free email domain (${r.details.domain}) is unusual for a business of this size.`,
      r.details,
    );
  }
  return pass("EMAIL_BUSINESS_OK", "Email domain is acceptable.", r.details);
}
