/**
 * The vendor application form, shared by the wizard (browser), the "What to fix" page and the
 * server actions. Pure: no I/O, safe in the browser.
 *
 * Field keys are the SAME names the pipeline's findings use ("gstin", "bank.ifsc", …), so a fix-list
 * item can open exactly the field it is about.
 */
import {
  checkBusinessEmail,
  checkPanEntityType,
  checkPanInGstin,
  checkPincodeState,
  ENTITY_LABELS,
  findState,
  gstStateName,
  sameState,
  sanitizeId,
  validateAccountNumber,
  validateCinOrLlpin,
  validateEmail,
  validateGstin,
  validateIfsc,
  validatePan,
  validatePhone,
  validatePincode,
  validateUdyam,
  normalizeUdyam,
  type EntityType,
} from "@/lib/validators";
import type { SubmissionForm } from "@/lib/submissions/service";

export const ENTITY_TYPES = Object.keys(ENTITY_LABELS) as EntityType[];

export const FIELD_KEYS = [
  "legal_name",
  "trade_name",
  "entity_type",
  "cin_or_llpin",
  "address_line",
  "city",
  "state",
  "pincode",
  "contact_name",
  "contact_email",
  "contact_phone",
  "website",
  "expected_annual_spend_inr",
  "category",
  "udyam_number",
  "msme_class_claimed",
  "gstin",
  "pan",
  "bank.holder_name",
  "bank.ifsc",
  "bank.account_number",
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
export type WizardValues = Partial<Record<FieldKey, string>>;

export const FIELD_LABELS: Record<FieldKey, string> = {
  legal_name: "Legal name",
  trade_name: "Trade name",
  entity_type: "Business type",
  cin_or_llpin: "CIN / LLPIN",
  address_line: "Address",
  city: "City",
  state: "State",
  pincode: "PIN code",
  contact_name: "Contact name",
  contact_email: "Contact email",
  contact_phone: "Contact phone",
  website: "Website",
  expected_annual_spend_inr: "Expected annual business with us (₹)",
  category: "What you supply",
  udyam_number: "Udyam registration number",
  msme_class_claimed: "MSME category",
  gstin: "GSTIN",
  pan: "PAN",
  "bank.holder_name": "Account holder name",
  "bank.ifsc": "IFSC",
  "bank.account_number": "Account number",
};

export const STEPS = [
  { key: "company", label: "Company", fields: ["legal_name", "trade_name", "entity_type", "cin_or_llpin", "address_line", "city", "state", "pincode", "contact_name", "contact_email", "contact_phone", "website", "expected_annual_spend_inr", "category", "udyam_number", "msme_class_claimed"] },
  { key: "tax", label: "Tax", fields: ["gstin", "pan"] },
  { key: "bank", label: "Bank", fields: ["bank.holder_name", "bank.ifsc", "bank.account_number"] },
  { key: "documents", label: "Documents", fields: [] },
  { key: "review", label: "Review & submit", fields: [] },
] as const satisfies readonly { key: string; label: string; fields: readonly FieldKey[] }[];
export type StepKey = (typeof STEPS)[number]["key"];

export function stepOfField(key: string): StepKey {
  return STEPS.find((s) => (s.fields as readonly string[]).includes(key))?.key ?? "documents";
}

export const DOCUMENT_SLOTS = ["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate", "msme_certificate", "other"] as const;
export type DocumentSlot = (typeof DOCUMENT_SLOTS)[number];

/** What each slot must show (Section 16: "what must be visible"). */
export const SLOT_INFO: Record<DocumentSlot, { label: string; mustShow: string; example: string }> = {
  gst_certificate: { label: "GST certificate", mustShow: "Form GST REG-06 with your GSTIN, legal name and address.", example: "All pages of the certificate from the GST portal (PDF is best)." },
  pan_card: { label: "PAN card", mustShow: "The company's 10-character PAN and name.", example: "A scan or clear photo of the card, flat and in focus." },
  cancelled_cheque: { label: "Cancelled cheque", mustShow: "Bank name, IFSC, account number and account name, with CANCELLED written across.", example: "A photo of one cheque leaf on a dark, flat surface, all four corners visible." },
  incorporation_certificate: { label: "Certificate of incorporation", mustShow: "Your CIN or LLPIN and company name.", example: "The certificate issued by the Ministry of Corporate Affairs." },
  msme_certificate: { label: "Udyam (MSME) certificate (optional)", mustShow: "Your Udyam number, enterprise name and classification (micro / small / medium).", example: "The Udyam Registration Certificate PDF from udyamregistration.gov.in." },
  other: { label: "Other document (optional)", mustShow: "Anything else you'd like us to see.", example: "" },
};

export type RulesForForm = {
  required_fields: Record<string, readonly string[]>;
  required_documents: Record<string, readonly string[]>;
  free_mail_domains: readonly string[];
  large_vendor_spend_inr: number;
};

export function requiredFields(rules: RulesForForm, entityType?: string): string[] {
  return [...(rules.required_fields._all ?? []), ...((entityType && rules.required_fields[entityType]) || [])];
}

export function requiredDocuments(rules: RulesForForm, entityType?: string): string[] {
  return [...((entityType && rules.required_documents[entityType]) || rules.required_documents.private_limited || [])];
}

export type FieldIssue = { error?: string; warning?: string; hint?: string };

/** Account state the form knows about: typed now, or already saved (encrypted) in the draft. */
export type AccountInput = { number: string; confirm: string; savedLast4: string | null };

/**
 * Plain-language problems for one field. `error` blocks moving on; `warning` is shown but never
 * blocks (the pipeline decides what it means — e.g. a GSTIN from another state can be legitimate).
 */
export function fieldIssue(key: FieldKey, v: WizardValues, rules: RulesForForm, account?: AccountInput): FieldIssue {
  const val = (v[key] ?? "").trim();
  const required = requiredFields(rules, v.entity_type).includes(key);
  if (key === "bank.account_number") {
    const a = account ?? { number: "", confirm: "", savedLast4: null };
    if (!a.number && !a.confirm && a.savedLast4) return { hint: `Saved: account ending ${a.savedLast4}.` };
    if (!a.number && !required) return {};
    const r = validateAccountNumber(a.number, a.confirm);
    return r.ok ? {} : { error: r.code === "ACCOUNT_CONFIRM_MISMATCH" && !a.confirm ? "Type the account number again to confirm it." : r.message };
  }
  if (!val) return required ? { error: `Enter your ${FIELD_LABELS[key].toLowerCase()}.` } : {};

  switch (key) {
    case "legal_name":
      return val.length < 3 ? { error: "Enter the full registered name of the business." } : {};
    case "entity_type":
      return ENTITY_TYPES.includes(val as EntityType) ? {} : { error: "Choose your business type." };
    case "cin_or_llpin": {
      if (!v.entity_type) return {};
      const r = validateCinOrLlpin(val, v.entity_type as EntityType);
      return r.ok ? {} : { error: r.message };
    }
    case "state":
      return findState(val) ? {} : { error: "Choose your state." };
    case "pincode": {
      const r = validatePincode(val);
      if (!r.ok) return { error: r.message };
      const s = v.state ? checkPincodeState(val, v.state) : null;
      return s && !s.ok && s.code === "PINCODE_STATE_WARNING" ? { warning: s.message } : {};
    }
    case "contact_email": {
      const r = validateEmail(val, rules.free_mail_domains);
      if (!r.ok) return { error: r.message };
      const spend = Number(v.expected_annual_spend_inr || 0);
      const b = checkBusinessEmail(val, { isLargeOrStrategic: spend >= rules.large_vendor_spend_inr, freeMailDomains: rules.free_mail_domains });
      return b.ok ? {} : { warning: `${b.message} Please use your company email address if you have one.` };
    }
    case "contact_phone": {
      const r = validatePhone(val);
      return r.ok ? {} : { error: r.message };
    }
    case "expected_annual_spend_inr":
      return /^\d+$/.test(val.replace(/[,\s]/g, "")) ? {} : { error: "Enter an amount in rupees, digits only." };
    case "gstin": {
      const r = validateGstin(val);
      if (!r.ok) return { error: r.code === "GSTIN_CHECKSUM" ? "This looks like a typo — please check each character." : r.message };
      const gstState = gstStateName(sanitizeId(val).slice(0, 2));
      if (v.state && sameState(sanitizeId(val).slice(0, 2), v.state) === false) {
        return { warning: `This GSTIN is registered in ${gstState}, but your address is in ${findState(v.state)?.name ?? v.state}. If you have a GST registration in ${findState(v.state)?.name ?? "that state"}, please use that GSTIN.` };
      }
      return {};
    }
    case "pan": {
      const r = validatePan(val);
      if (!r.ok) return { error: r.message };
      if (v.gstin && validateGstin(v.gstin).ok) {
        const g = checkPanInGstin(val, v.gstin);
        if (!g.ok && g.code === "PAN_GSTIN_MISMATCH") return { warning: `This PAN doesn't match the PAN inside your GSTIN (${g.details.panInGstin}). Please check both.` };
      }
      if (v.entity_type && ENTITY_TYPES.includes(v.entity_type as EntityType)) {
        const e = checkPanEntityType(val, v.entity_type as EntityType);
        if (!e.ok && e.code === "PAN_ENTITY_TYPE_MISMATCH") return { warning: e.message };
      }
      return {};
    }
    case "bank.ifsc": {
      const r = validateIfsc(val);
      return r.ok ? {} : { error: r.message };
    }
    case "udyam_number": {
      const r = validateUdyam(val);
      return r.ok ? { hint: r.message } : { error: r.message };
    }
    case "msme_class_claimed":
      return ["micro", "small", "medium"].includes(val) ? {} : { error: "Choose micro, small or medium." };
    default:
      return {};
  }
}

/** Every blocking error on a step, in field order (the wizard focuses the first). */
export function stepErrors(step: StepKey, v: WizardValues, rules: RulesForForm, account?: AccountInput): { key: FieldKey; error: string }[] {
  const s = STEPS.find((x) => x.key === step)!;
  const out: { key: FieldKey; error: string }[] = [];
  for (const key of s.fields as readonly FieldKey[]) {
    const e = fieldIssue(key, v, rules, account).error;
    if (e) out.push({ key, error: e });
  }
  return out;
}

/** Normalise what the wizard holds into the SubmissionForm the submission service stores. */
export function toSubmissionForm(v: WizardValues, accountNumber = ""): SubmissionForm {
  const spend = Number((v.expected_annual_spend_inr ?? "").replace(/[^\d]/g, ""));
  const s = (k: FieldKey) => (v[k] ?? "").trim();
  return {
    legal_name: s("legal_name"),
    trade_name: s("trade_name"),
    entity_type: s("entity_type"),
    gstin: sanitizeId(s("gstin")),
    pan: sanitizeId(s("pan")),
    cin_or_llpin: s("cin_or_llpin").toUpperCase(),
    address_line: s("address_line"),
    city: s("city"),
    state: findState(s("state"))?.name ?? s("state"),
    pincode: s("pincode").replace(/\s/g, ""),
    contact_name: s("contact_name"),
    contact_email: s("contact_email").toLowerCase(),
    contact_phone: s("contact_phone"),
    website: s("website"),
    expected_annual_spend_inr: Number.isFinite(spend) && spend > 0 ? spend : null,
    category: s("category"),
    udyam_number: s("udyam_number") ? normalizeUdyam(s("udyam_number")) : null,
    msme_class_claimed: (["micro", "small", "medium"].includes(s("msme_class_claimed")) ? s("msme_class_claimed") : null) as SubmissionForm["msme_class_claimed"],
    bank: { holder_name: s("bank.holder_name"), ifsc: sanitizeId(s("bank.ifsc")), account_number: accountNumber.replace(/\D/g, "") },
  };
}

/** Back from stored form_data (submissions.form_data) to wizard values. */
export function fromFormData(fd: Record<string, unknown> | null | undefined): WizardValues {
  const f = (fd ?? {}) as Record<string, unknown> & { bank?: Record<string, unknown> };
  const out: WizardValues = {};
  for (const k of FIELD_KEYS) {
    if (k.startsWith("bank.")) continue;
    const val = f[k];
    if (val !== null && val !== undefined && val !== "") out[k] = String(val);
  }
  if (f.bank?.holder_name) out["bank.holder_name"] = String(f.bank.holder_name);
  if (f.bank?.ifsc) out["bank.ifsc"] = String(f.bank.ifsc);
  return out;
}

/** "₹2.5 crore" / "₹40 lakh" helper text for the spend field. */
export function inrInWords(raw: string | undefined): string | undefined {
  const n = Number((raw ?? "").replace(/[^\d]/g, ""));
  if (!n) return undefined;
  if (n >= 10_000_000) return `₹${+(n / 10_000_000).toFixed(2)} crore`;
  if (n >= 100_000) return `₹${+(n / 100_000).toFixed(2)} lakh`;
  return `₹${n.toLocaleString("en-IN")}`;
}
