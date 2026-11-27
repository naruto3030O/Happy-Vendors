/**
 * PAN — 10 characters: AAAAA9999A  (CLAUDE.md Section 9.2)
 *  4th char = holder type · 5th char = first letter of company name / individual's surname
 */
import { detectConfusables, PAN_PATTERN, sanitizeId, type Confusable } from "./input-helpers";
import { panFromGstin } from "./gstin";
import { fail, pass, type ValidationResult } from "./result";

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export const PAN_HOLDER_TYPES = {
  C: "Company",
  P: "Individual",
  F: "Firm / LLP",
  H: "Hindu Undivided Family",
  A: "Association of Persons",
  T: "Trust",
  B: "Body of Individuals",
  L: "Local Authority",
  J: "Artificial Juridical Person",
  G: "Government",
} as const;
export type PanHolderCode = keyof typeof PAN_HOLDER_TYPES;

export type EntityType = "private_limited" | "public_limited" | "llp" | "partnership" | "proprietorship";

/** Which PAN 4th character each entity type must have. */
export const ENTITY_PAN_TYPE: Record<EntityType, PanHolderCode> = {
  private_limited: "C",
  public_limited: "C",
  llp: "F",
  partnership: "F",
  proprietorship: "P",
};

export const ENTITY_LABELS: Record<EntityType, string> = {
  private_limited: "Private Limited company",
  public_limited: "Public Limited company",
  llp: "LLP",
  partnership: "Partnership firm",
  proprietorship: "Proprietorship",
};

export type PanDetails = {
  input: string;
  normalized: string;
  holderType?: string;
  holderTypeLabel?: string;
  nameInitial?: string;
  confusables?: Confusable[];
};

export function validatePan(raw: string | null | undefined): ValidationResult<PanDetails> {
  const normalized = sanitizeId(raw);
  const details: PanDetails = { input: raw ?? "", normalized };

  if (!normalized) return fail("PAN_REQUIRED", "Enter your 10-character PAN.", details);
  if (normalized.length !== 10) {
    return fail("PAN_LENGTH", `A PAN has 10 characters; this has ${normalized.length}.`, details);
  }
  if (!PAN_REGEX.test(normalized)) {
    const confusables = detectConfusables(normalized, PAN_PATTERN);
    details.confusables = confusables;
    const hint = confusables[0] ? ` ${confusables[0].message}` : "";
    return fail("PAN_FORMAT", `A PAN is 5 letters, 4 digits, then 1 letter (e.g. AAKCS4821M).${hint}`, details);
  }

  details.holderType = normalized[3];
  details.nameInitial = normalized[4];
  const label = PAN_HOLDER_TYPES[details.holderType as PanHolderCode];
  if (!label) {
    return fail("PAN_HOLDER_TYPE_UNKNOWN", `The 4th character "${details.holderType}" isn't a valid PAN holder type.`, details);
  }
  details.holderTypeLabel = label;
  return pass("PAN_OK", `Valid PAN · ${label}.`, details);
}

/** Cross-check: PAN 4th character vs declared entity type (E7 → review finding). */
export function checkPanEntityType(
  pan: string | null | undefined,
  entityType: EntityType,
): ValidationResult<{ pan: string; holderType?: string; expectedHolderType: PanHolderCode; entityType: EntityType }> {
  const p = sanitizeId(pan);
  const expected = ENTITY_PAN_TYPE[entityType];
  const holderType = p[3];
  const details = { pan: p, holderType, expectedHolderType: expected, entityType };
  if (!PAN_REGEX.test(p)) return fail("PAN_FORMAT", "PAN must be valid before checking the entity type.", details);
  if (holderType === expected) {
    return pass("PAN_ENTITY_TYPE_OK", `PAN type matches a ${ENTITY_LABELS[entityType]}.`, details);
  }
  const found = PAN_HOLDER_TYPES[holderType as PanHolderCode] ?? holderType;
  return fail(
    "PAN_ENTITY_TYPE_MISMATCH",
    `This PAN belongs to a ${found.toLowerCase()}, but the business is registered as a ${ENTITY_LABELS[entityType]}.`,
    details,
  );
}

const NAME_STOPWORDS = new Set(["THE", "M/S", "MS", "MESSRS", "SHRI", "SRI", "MR", "MRS", "DR"]);

/**
 * Cross-check: PAN 5th character vs name. Companies/firms: first letter of the name (ignoring
 * "The", "M/s"). Individuals (proprietorship): the surname — accept the first letter of the last
 * or first word, since name order varies. A mismatch is a warning, not proof of fraud.
 */
export function checkPanNameInitial(
  pan: string | null | undefined,
  name: string | null | undefined,
  entityType?: EntityType,
): ValidationResult<{ pan: string; nameInitial?: string; acceptedInitials: string[]; name: string }> {
  const p = sanitizeId(pan);
  const words = (name ?? "")
    .toUpperCase()
    .replace(/[^A-Z\s/]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !NAME_STOPWORDS.has(w));
  const isIndividual = entityType === "proprietorship" || p[3] === "P";
  const accepted = isIndividual
    ? [...new Set([words.at(-1)?.[0], words[0]?.[0]].filter(Boolean) as string[])]
    : words[0]
      ? [words[0][0]]
      : [];
  const details = { pan: p, nameInitial: p[4], acceptedInitials: accepted, name: name ?? "" };

  if (!PAN_REGEX.test(p)) return fail("PAN_FORMAT", "PAN must be valid before checking the name.", details);
  if (!accepted.length) return fail("NAME_REQUIRED", "Enter the name to compare with the PAN.", details);
  if (accepted.includes(p[4])) return pass("PAN_NAME_INITIAL_OK", "PAN matches the name's initial.", details);
  return fail(
    "PAN_NAME_INITIAL_MISMATCH",
    `The 5th character of the PAN ("${p[4]}") doesn't match the ${isIndividual ? "surname" : "name"}'s first letter (${accepted.join(" or ")}).`,
    details,
  );
}

/**
 * Cross-check (E1, blocker): the PAN typed in the form must equal the PAN embedded in the GSTIN.
 * Each may be individually valid — that's exactly why this check matters.
 */
export function checkPanInGstin(
  pan: string | null | undefined,
  gstin: string | null | undefined,
): ValidationResult<{ pan: string; panInGstin?: string; differingPositions: number[] }> {
  const p = sanitizeId(pan);
  const embedded = panFromGstin(gstin);
  const differingPositions: number[] = [];
  if (embedded) for (let i = 0; i < 10; i++) if (p[i] !== embedded[i]) differingPositions.push(i + 1);
  const details = { pan: p, panInGstin: embedded, differingPositions };

  if (!embedded || p.length !== 10) return fail("PAN_GSTIN_INCOMPLETE", "Both PAN and GSTIN are needed for this check.", details);
  if (p === embedded) return pass("PAN_GSTIN_MATCH", "PAN matches the PAN inside the GSTIN.", details);
  return fail("PAN_GSTIN_MISMATCH", "The PAN doesn't match the PAN inside the GSTIN.", details);
}
