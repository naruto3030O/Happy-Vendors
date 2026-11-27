// Section 18 fixture data used across validator tests (all fictional).
export const FIXTURE_GSTINS = [
  { id: "F1", vendor: "Sharma Traders Private Limited", gstin: "07AAKCS4821M1ZY", state: "Delhi" },
  { id: "F2", vendor: "Rao Electricals Private Limited", gstin: "07AAKCR5502L1Z5", state: "Delhi" },
  { id: "F3", vendor: "Bharat Logistics Private Limited", gstin: "29AAGCB7311K1ZI", state: "Karnataka" },
  { id: "F4", vendor: "Nova Supplies Private Limited", gstin: "07AAJCN3917Q1ZT", state: "Delhi" },
  { id: "F5", vendor: "Mehta Packaging Private Limited", gstin: "27AALCM9134D1ZC", state: "Maharashtra" },
  { id: "F8", vendor: "Ganga Foods Private Limited", gstin: "09AAHCG6620P1Z2", state: "Uttar Pradesh" },
] as const;

export const SPEC_EXAMPLE_GSTIN = "27AAPFU0939F1ZV";

/** F2 / E1: typed PAN is valid on its own but differs from the PAN inside the GSTIN. */
export const F2_TYPED_PAN = "AAKCR5205L";

/** F3 / E2: three bank-holder names for Bharat Logistics Private Limited. */
export const BHARAT_LEGAL_NAME = "Bharat Logistics Private Limited";
export const BHARAT_HOLDERS = {
  a: "M/S BHARAT LOGISTICS PVT. LTD.",
  b: "BHARAT LOGISTIC SOLUTIONS",
  c: "RAJESH KUMAR",
} as const;
