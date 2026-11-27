/**
 * Company-name normaliser + similarity (CLAUDE.md Section 9.6).
 * Used for legal name vs bank-account holder vs GST registry name.
 *
 * Score = fuzzy token-set similarity in [0, 1]:
 *  1. Normalise both names (uppercase, strip "M/S"/"Messrs", expand PVT/LTD/CO/&, drop punctuation).
 *  2. Drop legal-form words (PRIVATE, LIMITED, LLP…) for the core comparison, so
 *     "SHARMA TRADERS" ≈ "Sharma Traders Private Limited" (banks often omit the suffix).
 *  3. For every token, take its best character-level match (Levenshtein ratio) in the other name.
 *     Coverage A→B and B→A are averaged, so extra words on either side lower the score
 *     ("BHARAT LOGISTIC SOLUTIONS" adds an unrelated word → review, not pass).
 * Word order doesn't matter; small typos cost a little; different names score low.
 *
 * Bands come from rules_config.name_match (default ≥0.92 pass, ≥0.75 review, else fail).
 * If both names state a legal form and they differ (e.g. LLP vs Private Limited), the band is
 * capped at "review" — same trading name, different legal entity, needs a human look.
 */
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { fail, pass, type ValidationResult } from "./result";

const EXPANSIONS: Record<string, string> = {
  PVT: "PRIVATE",
  PRIV: "PRIVATE",
  LTD: "LIMITED",
  LIM: "LIMITED",
  CO: "COMPANY",
  CORP: "CORPORATION",
  INTL: "INTERNATIONAL",
  BROS: "BROTHERS",
  MFG: "MANUFACTURING",
};

const LEGAL_FORM_WORDS = new Set(["PRIVATE", "PUBLIC", "LIMITED", "LLP", "OPC"]);

/** Step 1 of Section 9.6. Returns the normalised name as a single string. */
export function normalizeCompanyName(raw: string | null | undefined): string {
  return tokens(raw).join(" ");
}

function tokens(raw: string | null | undefined): string[] {
  const s = (raw ?? "")
    .toUpperCase()
    .replace(/^\s*(M\s*\/\s*S\.?|M\/S|MESSRS\.?)\s+/, "") // "M/S BHARAT…" → "BHARAT…"
    .replace(/&/g, " AND ")
    .replace(/\bL\.\s*L\.\s*P\.?/g, "LLP")
    .replace(/[^A-Z0-9\s]/g, " "); // "PVT." → "PVT"
  return s
    .split(/\s+/)
    .filter(Boolean)
    .filter((t, i) => !(i === 0 && (t === "MESSRS" || t === "MS"))) // "MS BHARAT" written without slash
    .map((t) => EXPANSIONS[t] ?? t);
}

/** Legal form stated in the name, if any: "private_limited" | "public_limited" | "llp" | undefined. */
export function legalFormOf(raw: string | null | undefined): "private_limited" | "public_limited" | "llp" | undefined {
  const t = tokens(raw);
  if (t.includes("LLP")) return "llp";
  if (t.includes("PRIVATE") && t.includes("LIMITED")) return "private_limited";
  if (t.includes("LIMITED")) return "public_limited";
  return undefined;
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function charSimilarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max;
}

function coverage(from: string[], to: string[]): number {
  if (!from.length || !to.length) return 0;
  const total = from.reduce((sum, a) => sum + Math.max(...to.map((b) => charSimilarity(a, b))), 0);
  return total / from.length;
}

/** Similarity score in [0, 1], rounded to 3 decimals. Symmetric. */
export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  let ca = ta.filter((t) => !LEGAL_FORM_WORDS.has(t));
  let cb = tb.filter((t) => !LEGAL_FORM_WORDS.has(t));
  // If a name is *only* legal-form words, compare the full token lists instead.
  if (!ca.length || !cb.length) {
    ca = ta;
    cb = tb;
  }
  const score = (coverage(ca, cb) + coverage(cb, ca)) / 2;
  return Math.round(score * 1000) / 1000;
}

export type NameMatchBands = { pass_at_or_above: number; review_at_or_above: number };
export type NameMatchBand = "pass" | "review" | "fail";

export function bandForScore(score: number, bands: NameMatchBands = DEFAULT_RULES.name_match): NameMatchBand {
  if (score >= bands.pass_at_or_above) return "pass";
  if (score >= bands.review_at_or_above) return "review";
  return "fail";
}

export type NameMatchDetails = {
  rawA: string;
  rawB: string;
  normalizedA: string;
  normalizedB: string;
  score: number;
  band: NameMatchBand;
  bands: NameMatchBands;
  legalFormA?: string;
  legalFormB?: string;
  legalFormConflict: boolean;
};

/**
 * Compare two names and place them in a band. Details carry raw + normalised names and the
 * score so the reviewer can see exactly why (Section 9.6 step 4).
 * Codes: NAME_MATCH_PASS · NAME_MATCH_REVIEW · NAME_MATCH_FAIL (→ BANK_NAME_* findings in the pipeline).
 */
export function matchNames(
  a: string | null | undefined,
  b: string | null | undefined,
  bands: NameMatchBands = DEFAULT_RULES.name_match,
): ValidationResult<NameMatchDetails> {
  const score = nameSimilarity(a, b);
  const legalFormA = legalFormOf(a);
  const legalFormB = legalFormOf(b);
  const legalFormConflict = !!legalFormA && !!legalFormB && legalFormA !== legalFormB;

  let band = bandForScore(score, bands);
  if (legalFormConflict && band === "pass") band = "review";

  const details: NameMatchDetails = {
    rawA: a ?? "",
    rawB: b ?? "",
    normalizedA: normalizeCompanyName(a),
    normalizedB: normalizeCompanyName(b),
    score,
    band,
    bands,
    legalFormA,
    legalFormB,
    legalFormConflict,
  };

  if (band === "pass") return pass("NAME_MATCH_PASS", "The names match.", details);
  if (band === "review") {
    return fail(
      "NAME_MATCH_REVIEW",
      legalFormConflict
        ? "The names match but describe different types of business entity."
        : "The names are similar but not the same.",
      details,
    );
  }
  return fail("NAME_MATCH_FAIL", "The names don't match.", details);
}
