/**
 * Plain-word labels for everything the staff screens show. Raw keys (check codes, enums, slot
 * names, audit actions) appear only in Dev Mode; everyone else reads these words.
 */

export const CHECK_LABEL: Record<string, string> = {
  PAN_GSTIN_MISMATCH: "PAN doesn’t match the PAN inside the GSTIN",
  GSTIN_INACTIVE: "GST registration cancelled or suspended",
  BANK_NAME_FAIL: "Bank account isn’t in the company’s name",
  BANK_NAME_REVIEW: "Bank account name only partly matches",
  DUPLICATE_BANK_ACCOUNT: "Bank account already used by another vendor",
  DUPLICATE_BANK_ACCOUNT_IN_PROGRESS: "Bank account used in another open application",
  IMPERSONATION: "Looks like it impersonates a known company",
  BRAND_NAME_USE: "Uses a well-known brand name",
  PROMPT_INJECTION: "Hidden instructions found in a document",
  PROMPT_INJECTION_WITH_MISMATCH: "Hidden instructions plus a mismatch",
  MISSING_DOCUMENT: "Required document missing",
  MISSING_FIELD: "Required detail missing",
  ILLEGIBLE_DOCUMENT: "Document can’t be read",
  WRONG_DOCUMENT_IN_SLOT: "Wrong document uploaded",
  UNKNOWN_DOCUMENT: "Document type not recognised",
  FORMAT_INVALID: "Detail written in the wrong format",
  DOCUMENT_EXPIRED: "Document has expired",
  PASSWORD_PROTECTED: "File is password-protected",
  FILE_TYPE_INVALID: "File type not allowed",
  FILE_TOO_LARGE: "File too large",
  DUPLICATE_FILE: "Same file uploaded twice",
  PAGES_TRUNCATED: "Only the first pages were read",
  AUTO_ROTATED: "Page was turned upright",
  GSTIN_FORM_VS_CERT: "Typed GSTIN differs from the GST certificate",
  PAN_FORM_VS_CARD: "Typed PAN differs from the PAN card",
  PAN_CARD_VS_GSTIN: "PAN card differs from the GSTIN",
  CIN_FORM_VS_CERT: "Typed CIN differs from the certificate",
  LEGAL_NAME_VS_DOCUMENT: "Legal name differs from the documents",
  ACCOUNT_VS_CHEQUE: "Account number differs from the cheque",
  IFSC_VS_CHEQUE: "IFSC differs from the cheque",
  ACCOUNT_HOLDER_VS_CHEQUE: "Bank holder name differs from the cheque",
  CHEQUE_BANK_VS_IFSC: "Cheque’s bank differs from the IFSC’s bank",
  CHEQUE_NOT_MARKED_CANCELLED: "Cheque isn’t marked “cancelled”",
  GSTIN_STATE_MISMATCH: "GSTIN state differs from the address state",
  PINCODE_STATE_WARNING: "PIN code looks unusual for the state",
  PAN_ENTITY_TYPE_MISMATCH: "PAN type doesn’t fit the business type",
  PAN_NAME_INITIAL_MISMATCH: "PAN doesn’t fit the company name",
  CIN_ENTITY_MISMATCH: "CIN doesn’t fit the business type",
  CIN_STATE_MISMATCH: "CIN state differs from the address state",
  TRADE_NAME_DIFFERS: "Trade name differs from legal name",
  FREE_MAIL_LARGE_VENDOR: "Large vendor using a free email address",
  GSTIN_NOT_IN_REGISTRY: "GSTIN not found in the GST registry",
  REGISTRY_NAME_MISMATCH: "Name differs from the GST registry",
  IFSC_NOT_FOUND: "IFSC not found",
  LOOKUP_UNAVAILABLE: "A lookup service was unavailable",
  AI_UNAVAILABLE: "Automated reading was unavailable",
  LOW_CONFIDENCE: "AI wasn’t sure about a key detail",
  DUPLICATE_APPLICATION: "An application for this GSTIN already exists",
  UDYAM_FORM_VS_CERT: "Typed Udyam number differs from the certificate",
  UDYAM_NAME_MISMATCH: "Udyam enterprise name differs",
  MSME_CLASS_MISMATCH: "MSME category differs from the certificate",
  MSME_NOT_VERIFIED: "MSME status not verified",
  REVIEWER_REQUEST: "Reviewer asked for a change",
};

const humanize = (s: string) => {
  const t = s.replace(/[_.]+/g, " ").trim().toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : s;
};

export const checkLabel = (code: string | null | undefined) => (code ? CHECK_LABEL[code] ?? humanize(code) : "—");

export const SEVERITY_LABEL: Record<string, string> = { blocker: "Blocker", review: "Needs a person", fixable: "Vendor can fix", info: "Note" };

export const VENDOR_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  processing: "Checking",
  needs_review: "Needs review",
  pending: "Waiting on vendor",
  approved: "Approved",
  rejected: "Rejected",
};
export const vendorStatusLabel = (s: string | null | undefined) => (s ? VENDOR_STATUS_LABEL[s] ?? humanize(s) : "—");

/** The engine's decision for a run (before any human decision). */
export const DECISION_LABEL: Record<string, string> = {
  approved: "Approved automatically",
  pending: "Vendor asked to fix",
  rejected: "Rejected",
  needs_review: "Waiting for a reviewer",
};
export const decisionLabel = (s: string | null | undefined) => (s ? DECISION_LABEL[s] ?? humanize(s) : "—");

export const RECOMMENDATION_LABEL: Record<string, string> = { approve: "Approve", reject: "Reject", review: "Your decision", request_info: "Ask the vendor" };
export const recommendationLabel = (s: string | null | undefined) => (s ? RECOMMENDATION_LABEL[s] ?? humanize(s) : "—");

export const RUN_STATUS_LABEL: Record<string, string> = { queued: "Queued", running: "Running", completed: "Finished", failed: "Failed" };
export const TRIGGER_LABEL: Record<string, string> = { submit: "First submission", resubmit: "Resubmitted after fixes", manual_rerun: "Re-run by staff" };

export const AUTONOMY_LABEL: Record<string, string> = {
  assist: "A person confirms every decision",
  auto_clean: "Clean applications are approved automatically",
};

export const SLOT_LABEL: Record<string, string> = {
  gst_certificate: "GST certificate",
  pan_card: "PAN card",
  cancelled_cheque: "Cancelled cheque",
  incorporation_certificate: "Incorporation certificate",
  msme_certificate: "Udyam (MSME) certificate",
  other: "Other document",
};
export const slotLabel = (s: string | null | undefined) => (s ? SLOT_LABEL[s] ?? humanize(s) : "—");

const FIELD_WORDS: Record<string, string> = {
  gstin: "GSTIN",
  pan: "PAN",
  ifsc: "IFSC",
  cin_or_llpin: "CIN / LLPIN",
  cin: "CIN",
  udyam_number: "Udyam number",
  legal_name: "Legal name",
  trade_name: "Trade name",
  company_name: "Company name",
  account_holder_name: "Account holder",
  account_number: "Account number",
  bank_name: "Bank",
  branch: "Branch",
  registered_office: "Registered office",
  date_of_incorporation: "Date of incorporation",
  enterprise_name: "Enterprise name",
  major_activity: "Major activity",
  constitution: "Business type",
  "bank.holder_name": "Account holder",
  "bank.ifsc": "IFSC",
  "bank.account_number": "Account number",
};
export const fieldLabel = (k: string | null | undefined) => (k ? FIELD_WORDS[k] ?? humanize(k) : "—");

const AUDIT_LABEL: Record<string, string> = {
  "auth.sign_in": "Signed in",
  "auth.demo_sign_in": "Signed in (demo)",
  "auth.sign_in_failed": "Sign-in failed",
  "auth.magic_link_request_accepted": "Supplier sign-in request accepted by Auth",
  "auth.magic_link_request_failed": "Supplier sign-in request failed",
  "auth.magic_link_refused_staff": "Supplier sign-in link refused (staff email)",
  "run.created": "Checks started",
  "run.started": "Checks started",
  "run.completed": "Checks finished",
  "run.failed": "Checks failed",
  "case.assigned": "Case assigned",
  "case.reassigned": "Case reassigned",
  "review.approved": "Approved",
  "review.rejected": "Rejected",
  "review.pending": "Asked the vendor for fixes",
  "sla.breached": "Deadline missed",
  "demo.reset": "Demo data reset",
  "demo.new_application": "Demo application cleared",
  "demo.clear_applications": "Demo applications cleared",
  "demo.case_aged": "Demo: case moved along its deadline",
  "audit.exported": "Audit log exported",
  "auth.step_up_failed": "Password re-check failed",
  "bank.full_number_viewed": "Full account number viewed",
  "profile.availability": "Availability changed",
  "run.rerun": "Checks re-run",
  "sla.sweep_manual": "Deadline check run by hand",
  "user.role_changed": "Role changed",
};
export const auditLabel = (action: string) => AUDIT_LABEL[action] ?? humanize(action.split(".").slice(-2).join(" "));

/**
 * Stored sentences from earlier runs, in plain words: autonomy keys and ISO dates
 * ("autonomy is assist", "2026-12-02") become "a person confirms every decision", "Wed 2 Dec".
 */
const STORED_PHRASES: [RegExp, string][] = [
  [/AI recommends APPROVE/g, "AI recommends approval"],
  [/AI recommends REJECT \(human must confirm\)/g, "AI recommends rejection (a person must confirm)"],
  [/Sent back to vendor \(PENDING\)/g, "Sent back to the vendor for fixes"],
  [/\bGSTIN not_found in simulated registry/g, "GSTIN not found in the GST registry (simulated)"],
  [/\bGSTIN unavailable in simulated registry/g, "GST registry lookup unavailable"],
  [/\bGSTIN not_found\b/g, "GSTIN not found in the registry"],
  [/\bGSTIN unavailable\b/g, "GST registry lookup unavailable"],
  [/\bIFSC not_found\b/g, "IFSC not found in the bank directory"],
  [/\bIFSC unavailable\b/g, "IFSC lookup unavailable"],
  [/ in simulated registry/g, " in the GST registry (simulated)"],
  [/\s*\((razorpay|fallback)\)/g, ""],
  [/Holder name score ([\d.]+) → (PASS|REVIEW|FAIL) \(pass ≥ ([\d.]+), review ≥ ([\d.]+)\)/g, "Account holder name $2 (score $1; match from $3, a person checks from $4)"],
  [/Account holder name PASS /g, "Account holder name matches "],
  [/Account holder name REVIEW /g, "Account holder name only partly matches "],
  [/Account holder name FAIL /g, "Account holder name doesn’t match "],
  [/\(pass ≥ ([\d.]+), review ≥ ([\d.]+)\)/g, "(match from $1, a person checks from $2)"],
  [/\b(\d+) (blocker|review) finding\(s\)/g, "$1 finding(s)"],
];

/** A rule code in stored text → its plain check name, e.g. GSTIN_FORM_VS_CERT → "typed GSTIN differs from the GST certificate". */
const codeWords = (code: string) => {
  const label = CHECK_LABEL[code];
  if (label) return /^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
  return code.toLowerCase().replace(/_/g, " ");
};

export function plainText(t: string): string {
  let s = t;
  for (const [re, to] of STORED_PHRASES) s = s.replace(re, to);
  return s
    // rule codes and enum values (UPPER_SNAKE / lower_snake) never reach the screen as-is
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, codeWords)
    .replace(/\b(needs_review|auto_clean|request_info|not_found|in_progress)\b/g, (k) => (k === "needs_review" ? "needs review" : k === "auto_clean" ? "clean applications are approved automatically" : k.replace(/_/g, " ")))
    .replace(/autonomy is assist, so a reviewer confirms/g, "a person confirms every decision, so a reviewer will confirm")
    .replace(/autonomy is auto_clean, so the vendor is approved automatically/g, "clean applications are approved automatically")
    .replace(/\bautonomy is assist\b/g, "a person confirms every decision")
    .replace(/\bautonomy is auto_clean\b/g, "clean applications are approved automatically")
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y, m, d) => new Date(`${y}-${m}-${d}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).replace(",", ""));
}

const ENTITY_WORDS: Record<string, string> = {
  private_limited: "Private Limited company",
  public_limited: "Public Limited company",
  llp: "LLP",
  partnership: "partnership",
  proprietorship: "proprietorship",
};

/**
 * A finding's internal message in plain words (Dev Mode off): no field keys, rule codes, document
 * keys or database ids. Dev Mode shows the stored text as it is.
 */
export function plainFinding(t: string): string {
  return plainText(
    t
      // "udyam_number: UDYAM_FORMAT — Udyam numbers look like…" → "Udyam registration number: Udyam numbers look like…"
      .replace(/^([a-z_.]+): [A-Z][A-Z0-9_]+ — /, (_, k: string) => `${fieldLabel(k)}: `)
      // database ids, with or without brackets
      .replace(/\s*\(?\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b\)?/g, "")
      .replace(/\s*\[(approved|pending|needs_review|processing|rejected|draft)\]/g, (_, st: string) => ` (${vendorStatusLabel(st).toLowerCase()})`)
      .replace(/:\s*\(?(approved|pending|needs_review|processing|rejected)\)?\.?$/, (_, st: string) => ` (${vendorStatusLabel(st).toLowerCase()}).`)
      .replace(/\s*\((ai|text-scan|ai \+ text-scan)\)/g, "")
      .replace(/\b(gst_certificate|pan_card|cancelled_cheque|incorporation_certificate|msme_certificate)\b/g, (k) => slotLabel(k).toLowerCase().replace(/^gst /, "GST ").replace(/^pan /, "PAN ").replace(/^msme /, "MSME "))
      .replace(/\b(private_limited|public_limited|llp|partnership|proprietorship)\b/g, (k) => ENTITY_WORDS[k] ?? k)
      .replace(/\bentity type\b/g, "business type")
      .replace(/\ba individual\b/g, "an individual")
      .replace(/\s+([.,])/g, "$1"),
  );
}
