import { describe, expect, it } from "vitest";
import {
  applyConfusableFixes,
  detectConfusables,
  digitsOnly,
  formatGstinForDisplay,
  formatIndianMobile,
  GSTIN_PATTERN,
  IFSC_PATTERN,
  PAN_PATTERN,
  sanitizeId,
} from "../input-helpers";
import { validateGstin } from "../gstin";
import { findState, sameState, stateByRocCode } from "../states";

describe("sanitizeId (paste handling)", () => {
  it("strips spaces, hyphens, dots, slashes, newlines and uppercases", () => {
    expect(sanitizeId(" 27-aapfu.0939f\n1zv\t")).toBe("27AAPFU0939F1ZV");
    expect(sanitizeId("HDFC / 0000 123")).toBe("HDFC0000123");
    expect(sanitizeId(null)).toBe("");
  });

  it("digitsOnly keeps digits", () => {
    expect(digitsOnly("+91 98765-43210")).toBe("919876543210");
  });
});

describe("formatGstinForDisplay", () => {
  it("formats a full GSTIN as SS-PPPPPPPPPP-EZC", () => {
    expect(formatGstinForDisplay("27AAPFU0939F1ZV")).toBe("27-AAPFU0939F-1ZV");
  });

  it("formats progressively while typing", () => {
    expect(formatGstinForDisplay("2")).toBe("2");
    expect(formatGstinForDisplay("27")).toBe("27");
    expect(formatGstinForDisplay("27A")).toBe("27-A");
    expect(formatGstinForDisplay("27AAPFU0939F")).toBe("27-AAPFU0939F");
    expect(formatGstinForDisplay("27AAPFU0939F1")).toBe("27-AAPFU0939F-1");
  });

  it("re-formats already hyphenated or messy input and caps at 15 chars", () => {
    expect(formatGstinForDisplay("27-aapfu0939f-1zv")).toBe("27-AAPFU0939F-1ZV");
    expect(formatGstinForDisplay("27AAPFU0939F1ZVXX")).toBe("27-AAPFU0939F-1ZV");
  });
});

describe("detectConfusables (O/0 and I/1)", () => {
  it("flags O typed in a GSTIN digit position with a friendly suggestion", () => {
    const c = detectConfusables("27AAPFUO939F1ZV", GSTIN_PATTERN);
    expect(c).toHaveLength(1);
    expect(c[0]).toEqual({ index: 7, found: "O", suggestion: "0", message: "Character 8: did you mean 0 (zero)?" });
  });

  it("flags I typed where a digit is required and 1 where a letter is required", () => {
    expect(detectConfusables("2IAAPFU0939F1ZV", GSTIN_PATTERN)[0]).toMatchObject({ index: 1, suggestion: "1" });
    expect(detectConfusables("AAKC14821M", PAN_PATTERN)[0]).toMatchObject({ index: 4, suggestion: "I", message: "Character 5: did you mean I (the letter)?" });
    expect(detectConfusables("0AKCS4821M", PAN_PATTERN)[0]).toMatchObject({ index: 0, suggestion: "O" });
  });

  it("flags 2 typed where GSTIN requires the letter Z", () => {
    expect(detectConfusables("27AAPFU0939F12V", GSTIN_PATTERN)[0]).toMatchObject({ index: 13, suggestion: "Z" });
  });

  it("flags O as the IFSC 5th character", () => {
    expect(detectConfusables("HDFCO000123", IFSC_PATTERN)[0]).toMatchObject({ index: 4, suggestion: "0" });
  });

  it("does not flag alphanumeric positions or correct input", () => {
    expect(detectConfusables("27AAPFU0939F1ZV", GSTIN_PATTERN)).toEqual([]);
    expect(detectConfusables("HDFC0O00123", IFSC_PATTERN)).toEqual([]); // branch part is alphanumeric
  });

  it("works on partial input", () => {
    expect(detectConfusables("27AAPFUO", GSTIN_PATTERN)).toHaveLength(1);
  });

  it("applyConfusableFixes turns a confused GSTIN back into a valid one", () => {
    const fixed = applyConfusableFixes("27AAPFUO939FIZV".replace("FIZV", "F1ZV"), GSTIN_PATTERN);
    expect(fixed).toBe("27AAPFU0939F1ZV");
    expect(validateGstin(fixed).ok).toBe(true);
    expect(applyConfusableFixes("O7AAKCS4821M1ZY", GSTIN_PATTERN)).toBe("07AAKCS4821M1ZY");
  });
});

describe("formatIndianMobile", () => {
  it("formats as 98765 43210", () => {
    expect(formatIndianMobile("9876543210")).toBe("98765 43210");
    expect(formatIndianMobile("+91 9876543210")).toBe("98765 43210");
    expect(formatIndianMobile("12345")).toBe("12345");
  });
});

describe("states lookup", () => {
  it("finds states by name, alias or GST code", () => {
    expect(findState("New Delhi")?.gst).toBe("07");
    expect(findState("NCT of Delhi")?.gst).toBe("07");
    expect(findState("maharashtra")?.gst).toBe("27");
    expect(findState("Orissa")?.name).toBe("Odisha");
    expect(findState("29")?.name).toBe("Karnataka");
    expect(findState("Jammu & Kashmir")?.gst).toBe("01");
    expect(findState("Nowhere")).toBeUndefined();
  });

  it("sameState compares across representations (used for E6 GSTIN state vs address)", () => {
    expect(sameState("07", "Delhi")).toBe(true);
    expect(sameState("07", "Maharashtra")).toBe(false);
    expect(sameState("07", "Nowhere")).toBeUndefined();
  });

  it("maps CIN RoC codes including aliases", () => {
    expect(stateByRocCode("TG")?.name).toBe("Telangana");
    expect(stateByRocCode("TS")?.name).toBe("Telangana");
    expect(stateByRocCode("OR")?.name).toBe("Odisha");
  });
});
