/**
 * Udyam (MSME) registration number: UDYAM-XX-00-0000000
 *   XX  two-letter state code (e.g. MH, KA, DL, UP)
 *   00  two-digit district code
 *   0000000 seven-digit serial
 * Pure; safe in the browser.
 */
import { fail, pass, type ValidationResult } from "./result";
import { stateByRocCode } from "./states";

export const UDYAM_REGEX = /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/;

/** Uppercase, and turn spaces / underscores / dots between groups into single hyphens. */
export function normalizeUdyam(raw: string | null | undefined): string {
  return (raw ?? "").toUpperCase().trim().replace(/[\s_.–—]+/g, "-").replace(/-+/g, "-");
}

export function validateUdyam(raw: string | null | undefined): ValidationResult<{ normalized: string; stateName?: string }> {
  const normalized = normalizeUdyam(raw);
  const details: { normalized: string; stateName?: string } = { normalized };
  if (!normalized) return fail("UDYAM_REQUIRED", "Enter your Udyam registration number.", details);
  if (!UDYAM_REGEX.test(normalized)) {
    return fail("UDYAM_FORMAT", "Udyam numbers look like UDYAM-MH-26-0012345 (state, district, 7-digit number).", details);
  }
  details.stateName = stateByRocCode(normalized.slice(6, 8))?.name;
  return pass("UDYAM_OK", details.stateName ? `Valid format · ${details.stateName}.` : "Valid format.", details);
}

export type MsmeClass = "micro" | "small" | "medium";

/** "Micro", "MICRO ENTERPRISE", "Small (2024-25)" → micro | small | medium. */
export function normalizeMsmeClass(raw: string | null | undefined): MsmeClass | undefined {
  const t = (raw ?? "").toLowerCase();
  if (/\bmicro\b/.test(t)) return "micro";
  if (/\bsmall\b/.test(t)) return "small";
  if (/\bmedium\b/.test(t)) return "medium";
  return undefined;
}

/** Manufacturing / services / trading. */
export function normalizeMsmeActivity(raw: string | null | undefined): "manufacturing" | "services" | "trading" | undefined {
  const t = (raw ?? "").toLowerCase();
  if (/manufactur/.test(t)) return "manufacturing";
  if (/trad/.test(t)) return "trading";
  if (/servic/.test(t)) return "services";
  return undefined;
}
