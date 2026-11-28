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
    // Added in Phase 3 (pipeline). Runs on rules v1 fall back to these defaults.
    FILE_TYPE_INVALID: "fixable",
    FILE_TOO_LARGE: "fixable",
    DUPLICATE_FILE: "fixable",
    UNKNOWN_DOCUMENT: "fixable",
    IFSC_NOT_FOUND: "fixable",
    PAN_FORM_VS_CARD: "fixable",
    CIN_FORM_VS_CERT: "fixable",
    ACCOUNT_VS_CHEQUE: "fixable",
    IFSC_VS_CHEQUE: "fixable",
    PAN_NAME_INITIAL_MISMATCH: "review",
    CIN_ENTITY_MISMATCH: "review",
    LEGAL_NAME_VS_DOCUMENT: "review",
    PAN_CARD_VS_GSTIN: "review",
    REGISTRY_NAME_MISMATCH: "review",
    ACCOUNT_HOLDER_VS_CHEQUE: "review",
    DUPLICATE_BANK_ACCOUNT_IN_PROGRESS: "review",
    BRAND_NAME_USE: "review",
    AI_UNAVAILABLE: "review",
    PAGES_TRUNCATED: "info",
    CIN_STATE_MISMATCH: "info",
    CHEQUE_NOT_MARKED_CANCELLED: "info",
    // Phase 7.5 — MSME (Udyam)
    UDYAM_FORM_VS_CERT: "fixable",
    UDYAM_NAME_MISMATCH: "review",
    MSME_CLASS_MISMATCH: "review",
    MSME_NOT_VERIFIED: "info",
    REVIEWER_REQUEST: "fixable",
  },
  quality: {
    /** Laplacian variance below this = blurry. Fixtures: clean photos ≈ 530, blurry ≈ 2. */
    blur_min: 40,
    min_dimension_px: 600,
    dark_mean_max: 45,
  },
  ai: {
    /** Key fields below this confidence → "low confidence" review finding. */
    low_confidence_below: 0.6,
    /** Only flag "wrong document in slot" when the classifier is at least this sure. */
    wrong_slot_min_confidence: 0.6,
  },
  /** Spend at or above this (₹1 Cr) counts as a "large vendor" for the free-mail check. */
  large_vendor_spend_inr: 10_000_000,
  /** Well-known brands: using one without being a verified strategic partner is an impersonation signal (E10). */
  protected_brand_names: ["MICROSOFT", "GOOGLE", "AMAZON", "APPLE", "INFOSYS", "WIPRO", "RELIANCE", "TATA CONSULTANCY", "ACCENTURE", "DELOITTE"],
  /**
   * Section 12 (Phase 7.5) — every weight admin-editable; the total is capped at 100.
   * Business-need signals (need-by, spend) come only from an employee's invite, never from what the
   * vendor typed. Priority changes queue ORDER only — never which checks run.
   */
  priority_weights: {
    /** Invited vendors only: days until the requester needs them. */
    need_by: { max: 30, bands_days: [{ within: 3, points: 30 }, { within: 7, points: 20 }, { within: 14, points: 10 }, { within: 30, points: 5 }] },
    critical_category: 15,
    /** Auto: no approved vendor yet in this category. */
    no_approved_vendor_in_category: 10,
    /** GSTIN AND email domain must match the strategic-partner list. */
    strategic_partner: 20,
    /** Requester-entered yearly spend; above the confirm threshold it counts only once an admin confirms it. */
    annual_spend: { max: 10, bands_inr: [{ below: 1_000_000, points: 3 }, { below: 10_000_000, points: 6 }, { below: null, points: 10 }] },
    /** Verified micro or small enterprise (Udyam certificate). Medium earns nothing. */
    msme_micro_small: 10,
    aging: { points_per_hour: 2, max: 15 },
    /** Score at or above this → "high" tier (24 h SLA). Strategic partners are always Tier 1. */
    high_tier_at_or_above: 40,
  },
  /** Categories the business can't run without (admin list). Matched case-insensitively. */
  critical_categories: ["Raw materials", "Logistics", "Packaging"],
  invites: {
    /** A need-by date sooner than this needs a written justification. */
    urgent_within_days: 3,
    /** Requester-entered spend above this (₹50 L) is "unverified" until an admin confirms it. */
    spend_confirm_above_inr: 5_000_000,
    expiry_days: 14,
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
