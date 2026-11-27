/**
 * UI input helpers (Section 16). Pure string functions shared by form fields and validators.
 */

/** Uppercase and strip everything people paste around IDs: spaces, hyphens, dots, slashes, newlines, tabs, underscores. */
export function sanitizeId(raw: string | null | undefined): string {
  return (raw ?? "").toUpperCase().replace(/[\s.\-_/\\]+/g, "");
}

/** Digits only (account numbers, pincodes, phones). */
export function digitsOnly(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\D+/g, "");
}

/**
 * Format a (possibly partial) GSTIN for display as you type: 27-AAPFU0939F-1ZV
 * (state – PAN – entity/Z/check). Storage always uses the sanitized, unhyphenated form.
 */
export function formatGstinForDisplay(raw: string | null | undefined): string {
  const v = sanitizeId(raw).slice(0, 15);
  const parts = [v.slice(0, 2), v.slice(2, 12), v.slice(12, 15)].filter(Boolean);
  return parts.join("-");
}

/** Format an Indian 10-digit mobile as "98765 43210". Returns input digits unchanged if not 10 long. */
export function formatIndianMobile(raw: string | null | undefined): string {
  let d = digitsOnly(raw);
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : d;
}

// ───────────────────────────────────────────────────── confusable characters

/** Character class allowed at each position: D digit, L letter, A alphanumeric, or a literal char. */
export type PositionPattern = string;

/** GSTIN: SS PPPPP NNNN P E Z C  → DD LLLLL DDDD L A Z A  (E is 1-9/A-Z, treated as A) */
export const GSTIN_PATTERN: PositionPattern = "DDLLLLLDDDDLAZA";
export const PAN_PATTERN: PositionPattern = "LLLLLDDDDL";
/** IFSC: 4 letters, literal 0, then 6 alphanumerics. */
export const IFSC_PATTERN: PositionPattern = "LLLL0AAAAAA";

const TO_DIGIT: Record<string, string> = { O: "0", I: "1" };
const TO_LETTER: Record<string, string> = { "0": "O", "1": "I" };
const NAMES: Record<string, string> = { "0": "0 (zero)", O: "O (the letter)", "1": "1 (one)", I: "I (the letter)", Z: "Z (the letter)", "2": "2 (two)" };

export type Confusable = {
  index: number; // 0-based position in the sanitized value
  found: string;
  suggestion: string;
  message: string; // "Character 3: did you mean 0 (zero)?"
};

/**
 * Flag O/0 and I/1 mix-ups (plus 2/Z where a literal Z is required) in positions where
 * only digits or only letters are allowed. Works on partial input.
 */
export function detectConfusables(raw: string | null | undefined, pattern: PositionPattern): Confusable[] {
  const v = sanitizeId(raw);
  const out: Confusable[] = [];
  for (let i = 0; i < v.length && i < pattern.length; i++) {
    const want = pattern[i];
    const ch = v[i];
    let suggestion: string | undefined;
    if (want === "D" && TO_DIGIT[ch]) suggestion = TO_DIGIT[ch];
    else if (want === "L" && TO_LETTER[ch]) suggestion = TO_LETTER[ch];
    else if (want === "0" && ch === "O") suggestion = "0";
    else if (want === "Z" && ch === "2") suggestion = "Z";
    if (suggestion) {
      out.push({
        index: i,
        found: ch,
        suggestion,
        message: `Character ${i + 1}: did you mean ${NAMES[suggestion] ?? suggestion}?`,
      });
    }
  }
  return out;
}

/** Apply every suggested confusable fix. Returns the corrected sanitized value. */
export function applyConfusableFixes(raw: string | null | undefined, pattern: PositionPattern): string {
  const chars = sanitizeId(raw).split("");
  for (const c of detectConfusables(raw, pattern)) chars[c.index] = c.suggestion;
  return chars.join("");
}
