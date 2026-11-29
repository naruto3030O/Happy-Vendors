/**
 * Smart upload (Section 14): turn the AI's reading of an uploaded document into suggested form
 * values, each marked with the document it came from. Pure, so it is unit-tested on the recorded
 * fixture readings.
 *
 * Rules:
 *  - Only values the model read with confidence ≥ the rules' low-confidence threshold are offered.
 *  - The bank account number is NEVER pre-filled: the vendor types it twice (Section 9.4). We only
 *    show the last 4 digits printed on the cheque so they can compare.
 *  - The caller decides what to apply: fields the vendor typed themselves are never overwritten.
 */
import type { DocumentReading } from "@/lib/ai/schemas";
import { DOCUMENT_TYPE_LABELS } from "@/lib/ai/schemas";
import { findState, normalizeMsmeClass, normalizeUdyam, sanitizeId, validateGstin } from "@/lib/validators";
import type { DocumentSlot, FieldKey } from "./form";

export type Suggestion = { key: FieldKey; value: string; confidence: number };

export type PrefillResult = {
  detectedType: string;
  /** The document is not what the slot asks for (shown at once, E9). */
  wrongSlot: string | null;
  legible: boolean;
  suggestions: Suggestion[];
  /** Last 4 digits of the account number printed on a cheque, for the vendor to compare. */
  chequeAccountLast4: string | null;
  /** Bank name printed on the cheque, shown next to the IFSC lookup. */
  chequeBank: string | null;
  /** Fields the document shows but the AI couldn't read confidently: the vendor types these ("please type it"). */
  unsure?: FieldKey[];
};

export function entityFromConstitution(text: string | null | undefined): string | undefined {
  const t = (text ?? "").toLowerCase();
  if (!t) return undefined;
  if (/limited liability partnership|\bllp\b/.test(t)) return "llp";
  if (/private limited|pvt\.? ?ltd/.test(t)) return "private_limited";
  if (/public limited|limited company|\bltd\b/.test(t)) return "public_limited";
  if (/partnership/.test(t)) return "partnership";
  if (/proprietor/.test(t)) return "proprietorship";
  return undefined;
}

/** "14, Block A, Connaught Place, New Delhi, Delhi - 110001" → line / city / state / pincode. */
export function splitIndianAddress(raw: string | null | undefined): { address_line?: string; city?: string; state?: string; pincode?: string } {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return {};
  const pin = text.match(/\b[1-9]\d{2}\s?\d{3}\b(?!.*\b[1-9]\d{2}\s?\d{3}\b)/)?.[0]?.replace(/\s/g, "");
  const rest = pin ? text.replace(new RegExp(`[\\s,–-]*${pin.slice(0, 3)}\\s?${pin.slice(3)}[\\s,.]*`), " ") : text;
  const parts = rest
    .split(",")
    .map((p) => p.replace(/[\s–-]+$/g, "").replace(/^[\s–-]+/g, "").trim())
    .filter(Boolean);
  let stateIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (findState(parts[i])) {
      stateIdx = i;
      break;
    }
  }
  const out: { address_line?: string; city?: string; state?: string; pincode?: string } = {};
  if (pin) out.pincode = pin;
  if (stateIdx >= 0) {
    out.state = findState(parts[stateIdx])!.name;
    const before = parts.slice(0, stateIdx);
    // "New Delhi, Delhi": the part before the state is the city, unless it IS the state.
    if (before.length >= 2) {
      out.city = before[before.length - 1];
      out.address_line = before.slice(0, -1).join(", ");
    } else if (before.length === 1) out.address_line = before[0];
  } else if (parts.length) {
    out.address_line = parts.join(", ");
  }
  return out;
}

export function suggestionsFromReading(reading: DocumentReading, slot: DocumentSlot, minConfidence = 0.6): PrefillResult {
  const t = reading.detected_type;
  const result: PrefillResult = {
    detectedType: t,
    wrongSlot: t !== slot && slot !== "other" ? `This looks like ${withArticle(DOCUMENT_TYPE_LABELS[t])}, not ${withArticle(DOCUMENT_TYPE_LABELS[slot])}. Please upload your ${DOCUMENT_TYPE_LABELS[slot]} here.` : null,
    legible: reading.legible,
    suggestions: [],
    chequeAccountLast4: null,
    chequeBank: null,
  };
  // Never pre-fill from a document that's in the wrong slot or unreadable: the vendor fixes the upload first.
  if (result.wrongSlot || !reading.legible) return result;

  const out = new Map<FieldKey, Suggestion>();
  const unsure = new Set<FieldKey>();
  const add = (key: FieldKey, value: string | null | undefined, confidence: number) => {
    const v = (value ?? "").trim();
    if (!v || out.has(key)) return;
    if (confidence < minConfidence) {
      unsure.add(key);
      return;
    }
    out.set(key, { key, value: v, confidence });
  };

  if (t === "gst_certificate" && reading.gst_certificate) {
    const f = reading.gst_certificate;
    const g = sanitizeId(f.gstin.value);
    if (validateGstin(g).ok) {
      add("gstin", g, f.gstin.confidence);
      add("pan", g.slice(2, 12), f.gstin.confidence); // PAN is characters 3–12 of the GSTIN
    }
    add("legal_name", f.legal_name.value, f.legal_name.confidence);
    if (f.trade_name.value && f.trade_name.value.trim().toUpperCase() !== (f.legal_name.value ?? "").trim().toUpperCase()) add("trade_name", f.trade_name.value, f.trade_name.confidence);
    add("entity_type", entityFromConstitution(f.constitution.value), f.constitution.confidence);
    const a = splitIndianAddress(f.address.value);
    add("address_line", a.address_line, f.address.confidence);
    add("city", a.city, f.address.confidence);
    add("state", a.state, f.address.confidence);
    add("pincode", a.pincode, f.address.confidence);
  }
  if (t === "pan_card" && reading.pan_card) {
    const f = reading.pan_card;
    add("pan", sanitizeId(f.pan.value), f.pan.confidence);
    add("legal_name", f.name.value, f.name.confidence);
  }
  if (t === "incorporation_certificate" && reading.incorporation_certificate) {
    const f = reading.incorporation_certificate;
    add("cin_or_llpin", sanitizeId(f.cin_or_llpin.value).replace(/^([A-Z]{3})(\d{4})$/, "$1-$2"), f.cin_or_llpin.confidence);
    add("legal_name", f.company_name.value, f.company_name.confidence);
    if (f.pan.value) add("pan", sanitizeId(f.pan.value), f.pan.confidence);
    const a = splitIndianAddress(f.registered_office.value);
    add("address_line", a.address_line, f.registered_office.confidence);
    add("city", a.city, f.registered_office.confidence);
    add("state", a.state, f.registered_office.confidence);
    add("pincode", a.pincode, f.registered_office.confidence);
  }
  if (t === "msme_certificate" && reading.msme_certificate) {
    const f = reading.msme_certificate;
    add("udyam_number", normalizeUdyam(f.udyam_number.value), f.udyam_number.confidence);
    add("msme_class_claimed", normalizeMsmeClass(f.classification.value), f.classification.confidence);
    add("legal_name", f.enterprise_name.value, f.enterprise_name.confidence);
  }
  if (t === "cancelled_cheque" && reading.cancelled_cheque) {
    const f = reading.cancelled_cheque;
    add("bank.ifsc", sanitizeId(f.ifsc.value), f.ifsc.confidence);
    add("bank.holder_name", f.account_holder_name.value, f.account_holder_name.confidence);
    const digits = (f.account_number.value ?? "").replace(/\D/g, "");
    if (digits.length >= 4 && f.account_number.confidence >= minConfidence) result.chequeAccountLast4 = digits.slice(-4);
    if (f.bank_name.value && f.bank_name.confidence >= minConfidence) result.chequeBank = f.bank_name.value.trim();
  }
  result.suggestions = [...out.values()];
  result.unsure = [...unsure].filter((k) => !out.has(k));
  return result;
}

function withArticle(label: string) {
  if (/^(a|an) /.test(label)) return label;
  return /^[aeiou]/i.test(label) ? `an ${label}` : `a ${label}`;
}

/**
 * Which suggestions to apply automatically: empty fields, and fields filled earlier from the SAME
 * slot (a replaced upload updates what it filled). Never a value the vendor typed, and never a value
 * another document already filled (the first document wins; mismatches are the pipeline's job).
 */
export function applicableSuggestions(
  suggestions: Suggestion[],
  slot: DocumentSlot,
  current: Partial<Record<FieldKey, string>>,
  prefilledFrom: Partial<Record<FieldKey, string>>,
): Suggestion[] {
  return suggestions.filter((s) => {
    const cur = (current[s.key] ?? "").trim();
    return (!cur || prefilledFrom[s.key] === slot) && cur !== s.value;
  });
}
