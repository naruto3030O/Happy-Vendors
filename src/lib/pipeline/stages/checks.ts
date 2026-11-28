/**
 * Stages 5–8: completeness → format → cross_field → cross_document.
 * Pure rules on the Phase 2 validators. No AI here: "AI extracts, code decides".
 */
import { hashAccountNumber } from "@/lib/crypto/bank";
import {
  checkCinEntityType,
  checkCinState,
  checkPanEntityType,
  checkPanInGstin,
  checkPanNameInitial,
  checkPincodeState,
  findState,
  gstStateName,
  matchNames,
  sanitizeId,
  stateByGstCode,
  validateCinOrLlpin,
  validateEmail,
  validateGstin,
  validateIfsc,
  validatePan,
  validatePhone,
  validatePincode,
  validateUdyam,
  type ValidationResult,
} from "@/lib/validators";
import { assessMsme } from "../msme";
import { FIELD_LABELS, makeFinding } from "../findings";
import type { Finding, PipelineContext, StageDef } from "../types";
import { confident, evidenceOf, field, plural } from "./util";

function formValue(ctx: PipelineContext, path: string): string | undefined {
  if (path === "bank.account_number") return ctx.bank?.account_number_hash ? "present" : undefined;
  if (path.startsWith("bank.")) {
    const k = path.slice(5) as "holder_name" | "ifsc";
    return (ctx.bank?.[k] ?? ctx.form.bank?.[k] ?? undefined) || undefined;
  }
  const v = (ctx.form as Record<string, unknown>)[path];
  return v === null || v === undefined || String(v).trim() === "" ? undefined : String(v);
}

// ───────────────────────────────────────────────────────────── 5. completeness

export const completeness: StageDef = {
  key: "completeness",
  label: "Completeness",
  async run(ctx) {
    const findings: Finding[] = [];
    const entity = ctx.form.entity_type;
    const reqFields: string[] = [
      ...ctx.rules.required_fields._all,
      ...((entity && (ctx.rules.required_fields as Record<string, readonly string[]>)[entity]) || []),
    ];
    const missingFields = reqFields.filter((p) => !formValue(ctx, p));
    for (const p of missingFields) {
      findings.push(
        makeFinding(ctx.rules, "completeness", "MISSING_FIELD", {
          internal: `Required field ${p} is empty${entity ? ` for ${entity}` : ""}.`,
          field: p,
        }),
      );
    }

    const reqDocs: readonly string[] = entity ? ctx.rules.required_documents[entity] ?? [] : [];
    const uploaded = new Set(ctx.docs.map((d) => d.row.slot));
    const missingDocs = reqDocs.filter((s) => !uploaded.has(s));
    for (const slot of missingDocs) {
      findings.push(
        makeFinding(ctx.rules, "completeness", "MISSING_DOCUMENT", {
          internal: `Required document ${slot} not uploaded (entity type ${entity}).`,
          vars: { slot },
          field: slot,
        }),
      );
    }
    return {
      summary:
        missingFields.length || missingDocs.length
          ? `Missing ${plural(missingFields.length, "field")} and ${plural(missingDocs.length, "document")}.`
          : `All ${reqFields.length} required fields and ${reqDocs.length} required documents present.`,
      output: { requiredFields: reqFields, missingFields, requiredDocuments: reqDocs, missingDocuments: missingDocs },
      findings,
    };
  },
};

// ───────────────────────────────────────────────────────────── 6. format

export const format: StageDef = {
  key: "format",
  label: "Format & checksums",
  async run(ctx) {
    const findings: Finding[] = [];
    const results: Record<string, { ok: boolean; code: string; message: string }> = {};
    const check = (fieldPath: string, value: string | undefined, fn: (v: string) => ValidationResult<unknown>) => {
      if (!value) return; // missing fields are completeness' job
      const r = fn(value);
      results[fieldPath] = { ok: r.ok, code: r.code, message: r.message };
      if (!r.ok) {
        findings.push(
          makeFinding(ctx.rules, "format", "FORMAT_INVALID", {
            internal: `${fieldPath}: ${r.code} — ${r.message}`,
            field: fieldPath,
            actual: fieldPath === "contact_email" || fieldPath === "contact_phone" ? null : value,
            vars: { field: fieldPath, detail: r.message },
          }),
        );
      }
    };
    const f = ctx.form;
    check("gstin", f.gstin, validateGstin);
    check("pan", f.pan, validatePan);
    if (f.entity_type && f.cin_or_llpin) check("cin_or_llpin", f.cin_or_llpin, (v) => validateCinOrLlpin(v, f.entity_type!));
    check("pincode", f.pincode, validatePincode);
    check("contact_phone", f.contact_phone, validatePhone);
    check("contact_email", f.contact_email, validateEmail);
    check("bank.ifsc", formValue(ctx, "bank.ifsc"), validateIfsc);
    check("udyam_number", f.udyam_number ?? undefined, validateUdyam); // optional MSME number (fixable if malformed)
    if (ctx.bank?.account_number_hash && !/^\d{4}$/.test(ctx.bank.account_last4 ?? "")) {
      findings.push(makeFinding(ctx.rules, "format", "FORMAT_INVALID", { internal: "Stored account number has no valid last-4.", field: "bank.account_number", vars: { field: "bank.account_number", detail: "Account numbers are 9 to 18 digits." } }));
    }
    const bad = Object.entries(results).filter(([, r]) => !r.ok).map(([k]) => FIELD_LABELS[k] ?? k);
    return {
      summary: bad.length ? `Format problems: ${bad.join(", ")}.` : `${plural(Object.keys(results).length, "identifier")} valid (incl. GSTIN checksum).`,
      output: { results },
      findings,
    };
  },
};

function valid(ctx: PipelineContext, key: string) {
  const r = (ctx.outputs.format as { results?: Record<string, { ok: boolean }> } | undefined)?.results?.[key];
  return !!r?.ok;
}

// ───────────────────────────────────────────────────────────── 7. cross_field

export const crossField: StageDef = {
  key: "cross_field",
  label: "Cross-field consistency",
  async run(ctx) {
    const findings: Finding[] = [];
    const f = ctx.form;
    const checks: { check: string; ok: boolean; detail: string }[] = [];
    const record = (check: string, r: ValidationResult<unknown>) => checks.push({ check, ok: r.ok, detail: r.message });

    if (valid(ctx, "gstin") && valid(ctx, "pan")) {
      const r = checkPanInGstin(f.pan, f.gstin);
      record("PAN inside GSTIN", r);
      if (!r.ok) {
        findings.push(
          makeFinding(ctx.rules, "cross_field", "PAN_GSTIN_MISMATCH", {
            internal: `Typed PAN ${r.details.pan} ≠ PAN inside GSTIN ${r.details.panInGstin} (differs at position(s) ${r.details.differingPositions.join(", ")}). Each is valid on its own.`,
            field: "pan",
            expected: r.details.panInGstin ?? null,
            actual: r.details.pan,
          }),
        );
      }
    }
    if (valid(ctx, "pan") && f.entity_type) {
      const r = checkPanEntityType(f.pan, f.entity_type);
      record("PAN 4th character vs business type", r);
      if (!r.ok) {
        findings.push(
          makeFinding(ctx.rules, "cross_field", "PAN_ENTITY_TYPE_MISMATCH", {
            internal: r.message,
            field: "pan",
            expected: r.details.expectedHolderType,
            actual: r.details.holderType ?? null,
          }),
        );
      }
    }
    if (valid(ctx, "pan") && f.legal_name) {
      const r = checkPanNameInitial(f.pan, f.legal_name, f.entity_type);
      record("PAN 5th character vs name", r);
      if (!r.ok) {
        findings.push(
          makeFinding(ctx.rules, "cross_field", "PAN_NAME_INITIAL_MISMATCH", {
            internal: r.message,
            field: "pan",
            expected: r.details.acceptedInitials.join(" or "),
            actual: r.details.nameInitial ?? null,
          }),
        );
      }
    }
    if (valid(ctx, "gstin") && f.state) {
      const code = sanitizeId(f.gstin).slice(0, 2);
      const gstState = stateByGstCode(code);
      const addr = findState(f.state);
      const ok = !!gstState && !!addr && gstState.gst === addr.gst;
      checks.push({ check: "GSTIN state vs address state", ok, detail: `${gstStateName(code)} vs ${addr?.name ?? f.state}` });
      if (!ok) {
        findings.push(
          makeFinding(ctx.rules, "cross_field", "GSTIN_STATE_MISMATCH", {
            internal: `GSTIN is registered in ${gstStateName(code)} (${code}) but the address is in ${addr?.name ?? `"${f.state}"`}. Could be a multi-state business; a reviewer may ask for the GSTIN of the address state.`,
            field: "state",
            expected: gstStateName(code) ?? code,
            actual: addr?.name ?? f.state,
          }),
        );
      }
    }
    if (valid(ctx, "pincode") && f.state) {
      const r = checkPincodeState(f.pincode, f.state);
      record("PIN code vs state", r);
      if (!r.ok && r.code === "PINCODE_STATE_WARNING") {
        findings.push(makeFinding(ctx.rules, "cross_field", "PINCODE_STATE_WARNING", { internal: r.message, field: "pincode", actual: f.pincode }));
      }
    }
    if (valid(ctx, "cin_or_llpin") && (f.entity_type === "private_limited" || f.entity_type === "public_limited")) {
      const s = checkCinState(f.cin_or_llpin, f.state);
      record("CIN state vs address state", s);
      if (!s.ok && s.code === "CIN_STATE_MISMATCH") {
        findings.push(makeFinding(ctx.rules, "cross_field", "CIN_STATE_MISMATCH", { internal: s.message, field: "cin_or_llpin", expected: s.details.addressState, actual: s.details.cinState }));
      }
      const e = checkCinEntityType(f.cin_or_llpin, f.entity_type);
      record("CIN company type vs business type", e);
      if (!e.ok && e.code === "CIN_ENTITY_MISMATCH") {
        findings.push(makeFinding(ctx.rules, "cross_field", "CIN_ENTITY_MISMATCH", { internal: e.message, field: "cin_or_llpin", actual: e.details.ownership ?? null }));
      }
    }
    const failed = checks.filter((c) => !c.ok).length;
    return {
      summary: failed ? `${plural(failed, "inconsistency", "inconsistencies")} between fields.` : `${plural(checks.length, "cross-check")} consistent.`,
      output: { checks },
      findings,
    };
  },
};

// ───────────────────────────────────────────────────────────── 8. cross_document

export const crossDocument: StageDef = {
  key: "cross_document",
  label: "Form vs documents",
  async run(ctx) {
    const findings: Finding[] = [];
    const f = ctx.form;
    const comparisons: { check: string; form?: string | null; document?: string | null; match: boolean | "n/a" }[] = [];
    const legal = f.legal_name ?? "";

    const compareId = (
      label: string,
      code: string,
      formVal: string | undefined,
      hit: ReturnType<typeof field>,
      formField: string,
    ) => {
      if (!formVal || !confident(ctx, hit)) {
        comparisons.push({ check: label, form: formVal ?? null, document: hit?.value ?? null, match: "n/a" });
        return;
      }
      const match = sanitizeId(formVal) === sanitizeId(hit.value);
      comparisons.push({ check: label, form: sanitizeId(formVal), document: sanitizeId(hit.value), match });
      if (!match) {
        findings.push(
          makeFinding(ctx.rules, "cross_document", code, {
            internal: `${label}: form "${sanitizeId(formVal)}" vs document "${sanitizeId(hit.value)}".`,
            field: formField,
            expected: sanitizeId(hit.value),
            actual: sanitizeId(formVal),
            evidence: evidenceOf(hit),
          }),
        );
      }
    };

    const compareName = (label: string, hit: ReturnType<typeof field>) => {
      if (!legal || !confident(ctx, hit)) {
        comparisons.push({ check: label, form: legal || null, document: hit?.value ?? null, match: "n/a" });
        return;
      }
      const m = matchNames(legal, hit.value, ctx.rules.name_match);
      comparisons.push({ check: `${label} (score ${m.details.score})`, form: legal, document: hit.value, match: m.ok });
      if (!m.ok) {
        findings.push(
          makeFinding(ctx.rules, "cross_document", "LEGAL_NAME_VS_DOCUMENT", {
            internal: `${label}: "${legal}" vs "${hit.value}" — similarity ${m.details.score} (${m.details.band}).`,
            field: "legal_name",
            expected: hit.value,
            actual: legal,
            evidence: evidenceOf(hit),
          }),
        );
      }
    };

    // GST certificate
    compareId("GSTIN: form vs GST certificate", "GSTIN_FORM_VS_CERT", f.gstin, field(ctx, "gst_certificate", "gstin"), "gstin");
    compareName("Legal name vs GST certificate", field(ctx, "gst_certificate", "legal_name"));

    // PAN card
    compareId("PAN: form vs PAN card", "PAN_FORM_VS_CARD", f.pan, field(ctx, "pan_card", "pan"), "pan");
    compareName("Legal name vs PAN card", field(ctx, "pan_card", "name"));
    // Document vs document: PAN card vs the PAN inside the GSTIN printed on the certificate.
    const cardPan = field(ctx, "pan_card", "pan");
    const certGstin = field(ctx, "gst_certificate", "gstin");
    if (confident(ctx, cardPan) && confident(ctx, certGstin)) {
      const inGstin = sanitizeId(certGstin.value).slice(2, 12);
      const match = sanitizeId(cardPan.value) === inGstin;
      comparisons.push({ check: "PAN card vs PAN inside certificate GSTIN", form: null, document: `${sanitizeId(cardPan.value)} / ${inGstin}`, match });
      if (!match) {
        findings.push(
          makeFinding(ctx.rules, "cross_document", "PAN_CARD_VS_GSTIN", {
            internal: `PAN card shows ${sanitizeId(cardPan.value)} but the GST certificate's GSTIN contains ${inGstin}.`,
            field: "pan",
            expected: inGstin,
            actual: sanitizeId(cardPan.value),
            evidence: evidenceOf(cardPan),
          }),
        );
      }
    }

    // Incorporation certificate
    compareId("CIN: form vs incorporation certificate", "CIN_FORM_VS_CERT", f.cin_or_llpin, field(ctx, "incorporation_certificate", "cin_or_llpin"), "cin_or_llpin");
    compareName("Legal name vs incorporation certificate", field(ctx, "incorporation_certificate", "company_name"));
    compareId("PAN: form vs incorporation certificate", "PAN_FORM_VS_CARD", f.pan, field(ctx, "incorporation_certificate", "pan"), "pan");

    // Cancelled cheque — account number compared via keyed hash (plaintext never leaves the bank row).
    const chequeAcct = field(ctx, "cancelled_cheque", "account_number");
    if (ctx.bank?.account_number_hash && confident(ctx, chequeAcct)) {
      const digits = chequeAcct.value.replace(/\D/g, "");
      const match = !!digits && hashAccountNumber(digits) === ctx.bank.account_number_hash;
      comparisons.push({ check: "Account number: form vs cheque", form: `•••• ${ctx.bank.account_last4}`, document: `•••• ${digits.slice(-4)}`, match });
      if (!match) {
        findings.push(
          makeFinding(ctx.rules, "cross_document", "ACCOUNT_VS_CHEQUE", {
            internal: `Typed account ending ${ctx.bank.account_last4} ≠ cheque account ending ${digits.slice(-4)}.`,
            field: "bank.account_number",
            expected: `•••• ${digits.slice(-4)}`,
            actual: `•••• ${ctx.bank.account_last4}`,
            evidence: evidenceOf(chequeAcct, { snippet: null }),
          }),
        );
      }
    } else comparisons.push({ check: "Account number: form vs cheque", match: "n/a" });
    compareId("IFSC: form vs cheque", "IFSC_VS_CHEQUE", formValue(ctx, "bank.ifsc"), field(ctx, "cancelled_cheque", "ifsc"), "bank.ifsc");

    const cancelled = field(ctx, "cancelled_cheque", "is_cancelled");
    if (cancelled && /^no$/i.test(cancelled.value.trim())) {
      findings.push(makeFinding(ctx.rules, "cross_document", "CHEQUE_NOT_MARKED_CANCELLED", { internal: "Cheque is not marked CANCELLED.", evidence: evidenceOf(cancelled) }));
    }

    // MSME (Udyam): certificate vs form (number, name, classification). Pure rules in msme.ts.
    const msmeDoc = ctx.docs.find((d) => d.reading?.detected_type === "msme_certificate");
    const cf = (k: string) => {
      const x = field(ctx, "msme_certificate", k);
      return x ? { value: x.value, confidence: x.confidence, page: x.page, snippet: x.snippet } : undefined;
    };
    const msme = assessMsme({
      typedNumber: f.udyam_number,
      claimedClass: f.msme_class_claimed,
      legalName: legal,
      certificate: msmeDoc ? { present: true, udyam_number: cf("udyam_number"), enterprise_name: cf("enterprise_name"), classification: cf("classification"), major_activity: cf("major_activity") } : null,
      minConfidence: ctx.rules.ai.low_confidence_below,
      nameBands: ctx.rules.name_match,
    });
    for (const i of msme.issues) {
      const hit = i.from ? field(ctx, "msme_certificate", i.from) : undefined;
      findings.push(makeFinding(ctx.rules, "cross_document", i.code, { internal: i.internal, field: i.field, expected: i.expected ?? null, actual: i.actual ?? null, evidence: hit ? evidenceOf(hit) : msmeDoc ? evidenceOf(msmeDoc) : null }));
    }
    if (msme.applies) {
      comparisons.push({ check: `MSME (Udyam): ${msme.verified ? `verified ${msme.class}` : "not verified"}`, form: f.udyam_number ?? null, document: msme.number, match: msme.verified });
      // Stored for the reviewer, the payment-terms flag and the future ERP push (Section 22).
      await ctx.db
        .from("vendors")
        .update({ msme_verified: msme.verified, msme_class: msme.verified ? msme.class : null, msme_activity: msme.verified ? msme.activity : null, payment_terms_days: msme.paymentTermsDays })
        .eq("id", ctx.vendor.id);
    }

    const done = comparisons.filter((c) => c.match !== "n/a");
    const mismatched = done.filter((c) => c.match === false).length;
    return {
      summary: mismatched
        ? `${plural(mismatched, "mismatch", "mismatches")} between the form and the documents.`
        : `${plural(done.length, "comparison")} between form and documents all match.`,
      output: { comparisons, msme: msme.applies ? { verified: msme.verified, class: msme.class, activity: msme.activity, number: msme.number, paymentTermsDays: msme.paymentTermsDays } : null },
      findings,
    };
  },
};
