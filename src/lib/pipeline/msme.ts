/**
 * MSME (Udyam) assessment — pure, so each edge case is unit-tested without the AI.
 *
 * Verified = the Udyam certificate was read confidently, its number has the right format and matches
 * what was typed (if typed), the enterprise name matches the legal name, and the classification is
 * readable and agrees with what the vendor claimed (if claimed).
 *
 *  - typed number in the wrong format           → FORMAT_INVALID (fixable; raised by the format stage)
 *  - typed number ≠ certificate number           → UDYAM_FORM_VS_CERT (fixable, likely a typo)
 *  - enterprise name ≠ legal name                → UDYAM_NAME_MISMATCH (review)
 *  - certificate says medium, vendor claimed small → MSME_CLASS_MISMATCH (review)
 *  - number typed but no certificate             → MSME_NOT_VERIFIED (info; no MSME points)
 * Only a verified MICRO or SMALL enterprise earns priority points and the payment-terms flag.
 */
import { matchNames, normalizeMsmeActivity, normalizeMsmeClass, normalizeUdyam, UDYAM_REGEX, type MsmeClass } from "@/lib/validators";

export type CertField = { value: string; confidence: number; page?: number | null; snippet?: string | null } | undefined;

export type MsmeIssue = { code: "UDYAM_FORM_VS_CERT" | "UDYAM_NAME_MISMATCH" | "MSME_CLASS_MISMATCH" | "MSME_NOT_VERIFIED"; internal: string; field: string | null; expected?: string | null; actual?: string | null; from?: "udyam_number" | "enterprise_name" | "classification" };

export type MsmeAssessment = {
  /** null: the vendor gave no MSME information at all. */
  applies: boolean;
  verified: boolean;
  class: MsmeClass | null;
  activity: "manufacturing" | "services" | "trading" | null;
  number: string | null;
  /** MSMED Act s.15: pay within 15 days (up to 45 with a written agreement) — micro and small only. */
  paymentTermsDays: number | null;
  issues: MsmeIssue[];
};

export function assessMsme(input: {
  typedNumber?: string | null;
  claimedClass?: string | null;
  legalName?: string | null;
  certificate: { present: boolean; udyam_number: CertField; enterprise_name: CertField; classification: CertField; major_activity: CertField } | null;
  minConfidence: number;
  nameBands: { pass_at_or_above: number; review_at_or_above: number };
}): MsmeAssessment {
  const typed = input.typedNumber ? normalizeUdyam(input.typedNumber) : null;
  const claimed = normalizeMsmeClass(input.claimedClass) ?? null;
  const cert = input.certificate;
  const out: MsmeAssessment = { applies: !!typed || !!claimed || !!cert?.present, verified: false, class: null, activity: null, number: typed, paymentTermsDays: null, issues: [] };
  if (!out.applies) return out;

  if (!cert?.present) {
    out.issues.push({ code: "MSME_NOT_VERIFIED", internal: "Udyam details given without the Udyam certificate; MSME status not verified (no MSME points).", field: null });
    return out;
  }
  const ok = (f: CertField): f is NonNullable<CertField> => !!f && !!f.value?.trim() && f.confidence >= input.minConfidence;

  let numberOk = false;
  if (ok(cert.udyam_number)) {
    const certNum = normalizeUdyam(cert.udyam_number.value);
    out.number = certNum;
    numberOk = UDYAM_REGEX.test(certNum);
    if (typed && UDYAM_REGEX.test(typed) && numberOk && typed !== certNum) {
      out.issues.push({ code: "UDYAM_FORM_VS_CERT", internal: `Udyam number typed ${typed} ≠ certificate ${certNum}.`, field: "udyam_number", expected: certNum, actual: typed, from: "udyam_number" });
      numberOk = false;
    }
  }

  let nameOk = false;
  if (ok(cert.enterprise_name) && input.legalName) {
    const m = matchNames(input.legalName, cert.enterprise_name.value, input.nameBands);
    nameOk = m.details.band === "pass";
    if (!nameOk) {
      out.issues.push({ code: "UDYAM_NAME_MISMATCH", internal: `Udyam enterprise name "${cert.enterprise_name.value}" vs legal name "${input.legalName}" — similarity ${m.details.score} (${m.details.band}).`, field: "legal_name", expected: cert.enterprise_name.value, actual: input.legalName, from: "enterprise_name" });
    }
  }

  const certClass = ok(cert.classification) ? normalizeMsmeClass(cert.classification.value) : undefined;
  let classOk = !!certClass;
  if (certClass && claimed && certClass !== claimed) {
    out.issues.push({ code: "MSME_CLASS_MISMATCH", internal: `Vendor claimed ${claimed}; the Udyam certificate says ${certClass}.`, field: "msme_class_claimed", expected: certClass, actual: claimed, from: "classification" });
    classOk = false;
  }

  out.activity = ok(cert.major_activity) ? (normalizeMsmeActivity(cert.major_activity.value) ?? null) : null;
  out.verified = numberOk && nameOk && classOk;
  out.class = certClass ?? null;
  if (!out.verified && !out.issues.length) {
    out.issues.push({ code: "MSME_NOT_VERIFIED", internal: "The Udyam certificate couldn't be read confidently enough to verify (number, name or classification).", field: null });
  }
  out.paymentTermsDays = out.verified && (certClass === "micro" || certClass === "small") ? 15 : null;
  return out;
}
