import { describe, expect, it } from "vitest";
import { checkPanEntityType, checkPanInGstin, checkPanNameInitial, validatePan } from "../pan";
import { F2_TYPED_PAN, FIXTURE_GSTINS } from "./fixtures";

describe("validatePan", () => {
  it.each(FIXTURE_GSTINS)("accepts the PAN inside fixture $id as a company PAN", ({ gstin }) => {
    const r = validatePan(gstin.slice(2, 12));
    expect(r.ok).toBe(true);
    expect(r.details.holderType).toBe("C");
    expect(r.details.holderTypeLabel).toBe("Company");
  });

  it("detects holder type from the 4th character", () => {
    expect(validatePan("AAPFU0939F").details.holderTypeLabel).toBe("Firm / LLP");
    expect(validatePan("ABCPK1234D").details.holderTypeLabel).toBe("Individual");
    expect(validatePan("AAATR1234Q").details.holderTypeLabel).toBe("Trust");
  });

  it("normalises pasted input", () => {
    expect(validatePan(" aakcs 4821-m ").details.normalized).toBe("AAKCS4821M");
    expect(validatePan(" aakcs 4821-m ").ok).toBe(true);
  });

  it("rejects empty, wrong length, bad pattern and unknown holder type", () => {
    expect(validatePan("").code).toBe("PAN_REQUIRED");
    expect(validatePan("AAKCS4821").code).toBe("PAN_LENGTH");
    expect(validatePan("AAKCS48211").code).toBe("PAN_FORMAT");
    expect(validatePan("AAKXS4821M").code).toBe("PAN_HOLDER_TYPE_UNKNOWN");
  });

  it("suggests O→0 / 1→I confusable fixes", () => {
    const r = validatePan("AAKCS4O21M"); // letter O in a digit position
    expect(r.code).toBe("PAN_FORMAT");
    expect(r.details.confusables?.[0]).toMatchObject({ index: 6, suggestion: "0" });
    const r2 = validatePan("AAKC14821M"); // digit 1 in a letter position
    expect(r2.details.confusables?.[0]).toMatchObject({ index: 4, suggestion: "I" });
  });
});

describe("checkPanEntityType (E7)", () => {
  it("passes when the 4th char matches the entity type", () => {
    expect(checkPanEntityType("AAKCS4821M", "private_limited").ok).toBe(true);
    expect(checkPanEntityType("AAKCS4821M", "public_limited").ok).toBe(true);
    expect(checkPanEntityType("AAPFU0939F", "llp").ok).toBe(true);
    expect(checkPanEntityType("AAPFU0939F", "partnership").ok).toBe(true);
    expect(checkPanEntityType("ABCPK1234D", "proprietorship").ok).toBe(true);
  });

  it("flags a Private Limited company whose PAN is an individual's (P)", () => {
    const r = checkPanEntityType("ABCPS1234D", "private_limited");
    expect(r.ok).toBe(false);
    expect(r.code).toBe("PAN_ENTITY_TYPE_MISMATCH");
    expect(r.details).toMatchObject({ holderType: "P", expectedHolderType: "C" });
    expect(r.message).toContain("individual");
  });
});

describe("checkPanNameInitial (5th character)", () => {
  it.each(FIXTURE_GSTINS)("matches fixture $id name", ({ gstin, vendor }) => {
    expect(checkPanNameInitial(gstin.slice(2, 12), vendor, "private_limited").ok).toBe(true);
  });

  it("ignores 'The' and 'M/s' prefixes for companies", () => {
    expect(checkPanNameInitial("AAKCS4821M", "The Sharma Traders Pvt Ltd").ok).toBe(true);
    expect(checkPanNameInitial("AAKCS4821M", "M/s Sharma Traders").ok).toBe(true);
  });

  it("uses the surname for individuals (either name order)", () => {
    expect(checkPanNameInitial("ABCPK1234D", "Rajesh Kumar", "proprietorship").ok).toBe(true);
    expect(checkPanNameInitial("ABCPK1234D", "Kumar Rajesh", "proprietorship").ok).toBe(true);
    expect(checkPanNameInitial("ABCPZ1234D", "Rajesh Kumar", "proprietorship").code).toBe("PAN_NAME_INITIAL_MISMATCH");
  });

  it("flags a company whose PAN initial doesn't match", () => {
    const r = checkPanNameInitial("AAKCS4821M", "Bharat Logistics Private Limited");
    expect(r.code).toBe("PAN_NAME_INITIAL_MISMATCH");
    expect(r.details.acceptedInitials).toEqual(["B"]);
  });
});

describe("checkPanInGstin (E1 blocker)", () => {
  it("passes when the PAN equals the GSTIN's embedded PAN", () => {
    expect(checkPanInGstin("AAKCS4821M", "07AAKCS4821M1ZY").code).toBe("PAN_GSTIN_MATCH");
  });

  it("F2: both IDs valid individually, but the typed PAN differs from the GSTIN's PAN", () => {
    expect(validatePan(F2_TYPED_PAN).ok).toBe(true);
    const r = checkPanInGstin(F2_TYPED_PAN, "07AAKCR5502L1Z5");
    expect(r.ok).toBe(false);
    expect(r.code).toBe("PAN_GSTIN_MISMATCH");
    expect(r.details).toMatchObject({ pan: "AAKCR5205L", panInGstin: "AAKCR5502L", differingPositions: [7, 9] });
  });

  it("reports incomplete input instead of a false mismatch", () => {
    expect(checkPanInGstin("", "07AAKCS4821M1ZY").code).toBe("PAN_GSTIN_INCOMPLETE");
    expect(checkPanInGstin("AAKCS4821M", "07AAK").code).toBe("PAN_GSTIN_INCOMPLETE");
  });
});
