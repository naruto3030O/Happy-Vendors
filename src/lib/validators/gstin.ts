/**
 * GSTIN — 15 characters: SS PPPPPPPPPP E Z C  (CLAUDE.md Section 9.1)
 *  SS state code · PPPPPPPPPP PAN · E entity number (1-9, A-Z) · Z default 'Z' · C mod-36 checksum
 */
import { detectConfusables, formatGstinForDisplay, GSTIN_PATTERN, sanitizeId, type Confusable } from "./input-helpers";
import { fail, pass, type ValidationResult } from "./result";
import { gstStateName, LEGACY_GST_CODES, stateByGstCode } from "./states";

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Mod-36 check character for the first 14 characters.
 * Values 0-9 → 0-9, A-Z → 10-35; odd positions ×1, even positions ×2;
 * each product contributes (product div 36) + (product mod 36);
 * check = (36 − sum mod 36) mod 36.
 */
export function computeGstinCheckChar(first14: string): string {
  const s = first14.toUpperCase();
  if (s.length !== 14) throw new Error("computeGstinCheckChar needs exactly 14 characters");
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARSET.indexOf(s[i]);
    if (value < 0) throw new Error(`Invalid GSTIN character '${s[i]}'`);
    const product = value * (i % 2 === 0 ? 1 : 2); // position 1 (index 0) is odd → ×1
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36];
}

export type GstinDetails = {
  input: string;
  normalized: string;
  display: string;
  stateCode?: string;
  stateName?: string;
  pan?: string;
  entityNumber?: string;
  checkChar?: string;
  expectedCheckChar?: string;
  confusables?: Confusable[];
};

export function validateGstin(raw: string | null | undefined): ValidationResult<GstinDetails> {
  const normalized = sanitizeId(raw);
  const details: GstinDetails = { input: raw ?? "", normalized, display: formatGstinForDisplay(normalized) };

  if (!normalized) return fail("GSTIN_REQUIRED", "Enter your 15-character GSTIN.", details);
  if (normalized.length !== 15) {
    return fail("GSTIN_LENGTH", `A GSTIN has 15 characters; this has ${normalized.length}.`, details);
  }

  details.stateCode = normalized.slice(0, 2);
  details.pan = normalized.slice(2, 12);
  details.entityNumber = normalized[12];
  details.checkChar = normalized[14];

  if (!GSTIN_REGEX.test(normalized)) {
    const confusables = detectConfusables(normalized, GSTIN_PATTERN);
    details.confusables = confusables;
    const hint = confusables[0] ? ` ${confusables[0].message}` : "";
    return fail("GSTIN_FORMAT", `This doesn't follow the GSTIN pattern (e.g. 27AAPFU0939F1ZV).${hint}`, details);
  }

  const stateName = gstStateName(details.stateCode);
  if (!stateName) {
    return fail("GSTIN_STATE_UNKNOWN", `"${details.stateCode}" isn't a valid GST state code.`, details);
  }
  details.stateName = stateByGstCode(details.stateCode)?.name ?? stateName;

  details.expectedCheckChar = computeGstinCheckChar(normalized.slice(0, 14));
  if (details.expectedCheckChar !== details.checkChar) {
    // Deliberately not "invalid": almost always a single mistyped character (Section 16).
    return fail("GSTIN_CHECKSUM", "This looks like a typo — please check each character.", details);
  }

  const legacy = LEGACY_GST_CODES[details.stateCode];
  return pass(
    "GSTIN_OK",
    legacy ? `Valid GSTIN (${legacy.name}).` : `Valid GSTIN · ${details.stateName}.`,
    details,
  );
}

/** PAN embedded in a GSTIN (characters 3-12), or undefined if too short. */
export function panFromGstin(gstin: string | null | undefined): string | undefined {
  const g = sanitizeId(gstin);
  return g.length >= 12 ? g.slice(2, 12) : undefined;
}

export type GstinHints = {
  display: string;
  length: number;
  stateName?: string;
  pan?: string;
  checksum: "incomplete" | "valid" | "typo" | "format";
  message?: string;
  confusables: Confusable[];
};

/** Live hints under the GSTIN field while the vendor types (Section 16). Works on partial input. */
export function gstinHints(raw: string | null | undefined): GstinHints {
  const v = sanitizeId(raw).slice(0, 15);
  const hints: GstinHints = {
    display: formatGstinForDisplay(v),
    length: v.length,
    checksum: "incomplete",
    confusables: detectConfusables(v, GSTIN_PATTERN),
  };
  if (v.length >= 2) hints.stateName = gstStateName(v.slice(0, 2));
  if (v.length >= 12) hints.pan = v.slice(2, 12);
  if (v.length === 15) {
    const r = validateGstin(v);
    hints.checksum = r.ok ? "valid" : r.code === "GSTIN_CHECKSUM" ? "typo" : "format";
    hints.message = r.message;
  }
  return hints;
}
