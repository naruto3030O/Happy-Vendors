/**
 * CIN (companies, 21 chars) and LLPIN (LLPs, AAA-1234)  — CLAUDE.md Section 9.5
 * CIN: L/U · 5-digit industry code · 2-letter RoC state · year · 3-letter ownership · 6-digit number
 */
import { sanitizeId } from "./input-helpers";
import type { EntityType } from "./pan";
import { fail, pass, type ValidationResult } from "./result";
import { findState, stateByRocCode } from "./states";

export const CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;
export const LLPIN_REGEX = /^[A-Z]{3}-[0-9]{4}$/;

export const CIN_OWNERSHIP: Record<string, string> = {
  PTC: "Private Limited",
  PLC: "Public Limited",
  OPC: "One Person Company",
  FTC: "Subsidiary of a Foreign Company",
  GOI: "Government of India company",
  SGC: "State Government company",
  NPL: "Not-for-profit (Section 8)",
  GAP: "Public company with guarantee",
  GAT: "Private company with guarantee",
  ULL: "Public unlimited company",
  ULT: "Private unlimited company",
};

/** Which ownership codes fit each company entity type. */
const ENTITY_OWNERSHIP: Partial<Record<EntityType, string[]>> = {
  private_limited: ["PTC", "OPC", "FTC", "GAT", "ULT", "NPL"],
  public_limited: ["PLC", "GOI", "SGC", "GAP", "ULL", "NPL", "FTC"],
};

export type CinDetails = {
  input: string;
  normalized: string;
  listing?: "listed" | "unlisted";
  industryCode?: string;
  rocState?: string;
  stateName?: string;
  year?: number;
  ownership?: string;
  ownershipLabel?: string;
  registrationNumber?: string;
};

export function validateCin(raw: string | null | undefined, now: Date = new Date()): ValidationResult<CinDetails> {
  const normalized = sanitizeId(raw);
  const details: CinDetails = { input: raw ?? "", normalized };

  if (!normalized) return fail("CIN_REQUIRED", "Enter your 21-character Corporate Identification Number (CIN).", details);
  if (normalized.length !== 21) return fail("CIN_LENGTH", `A CIN has 21 characters; this has ${normalized.length}.`, details);
  if (!CIN_REGEX.test(normalized)) {
    return fail("CIN_FORMAT", "This doesn't follow the CIN pattern (e.g. U74999DL2015PTC123456).", details);
  }

  details.listing = normalized[0] === "L" ? "listed" : "unlisted";
  details.industryCode = normalized.slice(1, 6);
  details.rocState = normalized.slice(6, 8);
  details.year = Number(normalized.slice(8, 12));
  details.ownership = normalized.slice(12, 15);
  details.registrationNumber = normalized.slice(15);
  details.ownershipLabel = CIN_OWNERSHIP[details.ownership];
  details.stateName = stateByRocCode(details.rocState)?.name;

  if (details.year < 1850 || details.year > now.getFullYear()) {
    return fail("CIN_YEAR", `The incorporation year in the CIN (${details.year}) isn't plausible.`, details);
  }
  if (!details.stateName) {
    return fail("CIN_STATE_UNKNOWN", `"${details.rocState}" isn't a recognised state code in a CIN.`, details);
  }
  if (!details.ownershipLabel) {
    return fail("CIN_OWNERSHIP_UNKNOWN", `"${details.ownership}" isn't a recognised company type code in a CIN.`, details);
  }
  return pass("CIN_OK", `Valid CIN · ${details.ownershipLabel}, ${details.stateName}, ${details.year}.`, details);
}

export type LlpinDetails = { input: string; normalized: string };

/** LLPIN: AAA-1234. Accepts input with or without the hyphen; normalizes to the hyphenated form. */
export function validateLlpin(raw: string | null | undefined): ValidationResult<LlpinDetails> {
  const compact = sanitizeId(raw);
  const normalized = compact.length === 7 ? `${compact.slice(0, 3)}-${compact.slice(3)}` : compact;
  const details = { input: raw ?? "", normalized };
  if (!compact) return fail("LLPIN_REQUIRED", "Enter your LLP Identification Number (LLPIN).", details);
  if (!LLPIN_REGEX.test(normalized)) return fail("LLPIN_FORMAT", "An LLPIN is 3 letters and 4 digits (e.g. AAB-1234).", details);
  return pass("LLPIN_OK", "Valid LLPIN.", details);
}

/** CIN for companies, LLPIN for LLPs; not applicable to partnerships / proprietorships. */
export function validateCinOrLlpin(
  raw: string | null | undefined,
  entityType: EntityType,
  now: Date = new Date(),
): ValidationResult<CinDetails | LlpinDetails | { normalized: string }> {
  if (entityType === "llp") return validateLlpin(raw);
  if (entityType === "private_limited" || entityType === "public_limited") return validateCin(raw, now);
  return pass("CIN_NOT_APPLICABLE", "No CIN/LLPIN needed for this business type.", { normalized: sanitizeId(raw) });
}

/** Warning-level cross-check: CIN state letters vs registered-office state. */
export function checkCinState(
  cin: string | null | undefined,
  state: string | null | undefined,
): ValidationResult<{ cinState?: string; addressState?: string }> {
  const parsed = validateCin(cin);
  const cinState = parsed.details.stateName;
  const addressState = findState(state)?.name;
  const details = { cinState, addressState };
  if (!parsed.ok || !cinState) return fail("CIN_INVALID", "CIN must be valid before comparing states.", details);
  if (!addressState) return fail("STATE_UNKNOWN", "We couldn't recognise the address state.", details);
  if (cinState === addressState) return pass("CIN_STATE_OK", "CIN state matches the address.", details);
  return fail(
    "CIN_STATE_MISMATCH",
    `The CIN says the company was registered in ${cinState}, but the address is in ${addressState}.`,
    details,
  );
}

/** Warning-level cross-check: CIN ownership code vs declared entity type (e.g. PLC vs Private Limited). */
export function checkCinEntityType(
  cin: string | null | undefined,
  entityType: EntityType,
): ValidationResult<{ ownership?: string; entityType: EntityType }> {
  const parsed = validateCin(cin);
  const ownership = parsed.details.ownership;
  const allowed = ENTITY_OWNERSHIP[entityType];
  const details = { ownership, entityType };
  if (!allowed) return pass("CIN_NOT_APPLICABLE", "No CIN check for this business type.", details);
  if (!parsed.ok || !ownership) return fail("CIN_INVALID", "CIN must be valid before comparing the company type.", details);
  if (allowed.includes(ownership)) return pass("CIN_ENTITY_OK", "CIN company type matches.", details);
  return fail(
    "CIN_ENTITY_MISMATCH",
    `The CIN says "${CIN_OWNERSHIP[ownership] ?? ownership}", which doesn't match the business type you selected.`,
    details,
  );
}

/** Whole years since incorporation, for priority scoring (Section 12). */
export function yearsInBusinessFromCin(cin: string | null | undefined, now: Date = new Date()): number | undefined {
  const r = validateCin(cin, now);
  return r.ok && r.details.year !== undefined ? Math.max(0, now.getFullYear() - r.details.year) : undefined;
}
