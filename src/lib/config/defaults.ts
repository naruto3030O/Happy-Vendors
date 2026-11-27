// Default admin-editable configuration (CLAUDE.md Sections 7, 9.6, 10, 11, 12).
// Seeded as version 1. Admins edit via the console (Phase 7); every save is a new version.

export const DEFAULT_RULES = {
  country: "IN",
  name_match: { pass_at_or_above: 0.92, review_at_or_above: 0.75 }, // below review → blocker
  required_documents: {
    private_limited: ["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate"],
    public_limited: ["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate"],
    llp: ["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate"],
    partnership: ["gst_certificate", "pan_card", "cancelled_cheque"],
    proprietorship: ["gst_certificate", "pan_card", "cancelled_cheque"],
  },
  required_fields: {
    _all: ["legal_name", "entity_type", "gstin", "pan", "address_line", "city", "state", "pincode",
      "contact_name", "contact_email", "contact_phone", "bank.holder_name", "bank.account_number", "bank.ifsc"],
    private_limited: ["cin_or_llpin"],
    public_limited: ["cin_or_llpin"],
    llp: ["cin_or_llpin"],
  },
  document_max_age_days: { cancelled_cheque: null as number | null },
  limits: { max_file_mb: 10, max_pages_processed: 5, max_files_per_submission: 8 },
  pending: { expiry_days: 14, reminder_days: [3, 7] },
  free_mail_domains: ["gmail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "rediffmail.com", "live.com", "icloud.com", "proton.me", "protonmail.com"],
  // Section 10 default severities, keyed by check_code. Admin may override per check.
  severity: {
    PAN_GSTIN_MISMATCH: "blocker",
    GSTIN_INACTIVE: "blocker",
    BANK_NAME_FAIL: "blocker",
    DUPLICATE_BANK_ACCOUNT: "blocker",
    IMPERSONATION: "blocker",
    PROMPT_INJECTION_WITH_MISMATCH: "blocker",
    MISSING_DOCUMENT: "fixable",
    MISSING_FIELD: "fixable",
    ILLEGIBLE_DOCUMENT: "fixable",
    WRONG_DOCUMENT_IN_SLOT: "fixable",
    FORMAT_INVALID: "fixable",
    DOCUMENT_EXPIRED: "fixable",
    PASSWORD_PROTECTED: "fixable",
    GSTIN_FORM_VS_CERT: "fixable",
    CHEQUE_BANK_VS_IFSC: "fixable",
    DUPLICATE_APPLICATION: "fixable",
    BANK_NAME_REVIEW: "review",
    GSTIN_STATE_MISMATCH: "review",
    PAN_ENTITY_TYPE_MISMATCH: "review",
    FREE_MAIL_LARGE_VENDOR: "review",
    GSTIN_NOT_IN_REGISTRY: "review",
    LOOKUP_UNAVAILABLE: "review",
    LOW_CONFIDENCE: "review",
    PROMPT_INJECTION: "review",
    AUTO_ROTATED: "info",
    PINCODE_STATE_WARNING: "info",
    TRADE_NAME_DIFFERS: "info",
  },
  priority_weights: {
    strategic_partner: 40,
    annual_spend: { max: 20, bands_inr: [{ below: 1_000_000, points: 5 }, { below: 10_000_000, points: 12 }, { below: null, points: 20 }] },
    years_in_business: { max: 10, points_per_year: 1 },
    completeness: 15,
    aging: { points_per_hour: 2, max: 15 },
  },
} as const;

export const DEFAULT_CHECKLIST = [
  { key: "legal_name_verified", label: "Legal name verified", required: true, applies_when: null },
  { key: "gstin_matches_certificate", label: "GSTIN matches certificate", required: true, applies_when: null },
  { key: "pan_verified", label: "PAN verified", required: true, applies_when: null },
  { key: "bank_holder_verified", label: "Bank holder name verified", required: true, applies_when: null },
  { key: "cheque_matches_ifsc", label: "Cancelled cheque matches IFSC bank", required: true, applies_when: null },
  { key: "address_verified", label: "Address verified", required: true, applies_when: null },
  { key: "contact_verified", label: "Contact verified", required: false, applies_when: null },
];

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  autonomy_level: "assist", // 'assist' | 'auto_clean' — Assumption 4
  session_policy: {
    idle_timeout_minutes: 30, // 15 | 30 | 60
    require_relogin_every_session: false,
    step_up_before_decision: true,
    allowed_staff_email_domain: null,
  },
  sla_hours: { tier1: 4, high: 24, standard: 48 },
  demo_mode: false,
};
