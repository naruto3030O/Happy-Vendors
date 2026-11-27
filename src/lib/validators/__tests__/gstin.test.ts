import { describe, expect, it } from "vitest";
import { computeGstinCheckChar, gstinHints, GSTIN_REGEX, panFromGstin, validateGstin } from "../gstin";
import { FIXTURE_GSTINS, SPEC_EXAMPLE_GSTIN } from "./fixtures";

/** Build a GSTIN with a correct check character from its first 14 chars. */
const withCheck = (first14: string) => first14 + computeGstinCheckChar(first14);

describe("validateGstin", () => {
  it("accepts the spec example 27AAPFU0939F1ZV and parses its parts", () => {
    const r = validateGstin(SPEC_EXAMPLE_GSTIN);
    expect(r.ok).toBe(true);
    expect(r.code).toBe("GSTIN_OK");
    expect(r.details).toMatchObject({
      normalized: "27AAPFU0939F1ZV",
      display: "27-AAPFU0939F-1ZV",
      stateCode: "27",
      stateName: "Maharashtra",
      pan: "AAPFU0939F",
      entityNumber: "1",
      checkChar: "V",
      expectedCheckChar: "V",
    });
  });

  it.each(FIXTURE_GSTINS)("accepts fixture $id ($vendor) $gstin", ({ gstin, state }) => {
    const r = validateGstin(gstin);
    expect(r.ok, r.message).toBe(true);
    expect(r.details.stateName).toBe(state);
  });

  it("rejects a one-character typo as a checksum failure with the typo message", () => {
    const typo = "27AAPFU0939F1ZW"; // last char V → W
    const r = validateGstin(typo);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("GSTIN_CHECKSUM");
    expect(r.message).toBe("This looks like a typo — please check each character.");
    expect(r.details.expectedCheckChar).toBe("V");
  });

  it("catches EVERY single-character substitution in every fixture GSTIN", () => {
    const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let mutations = 0;
    for (const { gstin } of [{ gstin: SPEC_EXAMPLE_GSTIN }, ...FIXTURE_GSTINS]) {
      for (let i = 0; i < 15; i++) {
        for (const c of chars) {
          if (c === gstin[i]) continue;
          const mutated = gstin.slice(0, i) + c + gstin.slice(i + 1);
          const r = validateGstin(mutated);
          expect(r.ok, `${mutated} should fail`).toBe(false);
          // Where the typo still looks like a GSTIN, it's the checksum that catches it.
          if (GSTIN_REGEX.test(mutated) && r.code !== "GSTIN_STATE_UNKNOWN") expect(r.code).toBe("GSTIN_CHECKSUM");
          mutations++;
        }
      }
    }
    expect(mutations).toBeGreaterThan(3000);
  });

  it("accepts pasted input with spaces, hyphens, dots, newlines and lowercase", () => {
    expect(validateGstin(" 27-aapfu0939f-1zv ").ok).toBe(true);
    expect(validateGstin("27 AAPFU.0939F\n1ZV").ok).toBe(true);
  });

  it("reports required / length / format errors in plain language", () => {
    expect(validateGstin("").code).toBe("GSTIN_REQUIRED");
    expect(validateGstin(null).code).toBe("GSTIN_REQUIRED");
    const short = validateGstin("27AAPFU0939F1Z");
    expect(short.code).toBe("GSTIN_LENGTH");
    expect(short.message).toContain("14");
    expect(validateGstin("27AAPFU0939F1AV").code).toBe("GSTIN_FORMAT"); // 14th must be Z
  });

  it("suggests the fix when a letter O is typed where a digit is required", () => {
    const r = validateGstin("27AAPFUO939F1ZV"); // O instead of 0 at position 8
    expect(r.code).toBe("GSTIN_FORMAT");
    expect(r.details.confusables?.[0]).toMatchObject({ index: 7, found: "O", suggestion: "0" });
    expect(r.message).toContain("did you mean 0 (zero)?");
  });

  it("rejects an unknown state code even with a correct checksum", () => {
    const r = validateGstin(withCheck("00AAPFU0939F1Z"));
    expect(r.code).toBe("GSTIN_STATE_UNKNOWN");
  });

  it("accepts legacy codes (28 old Andhra Pradesh, 97 Other Territory)", () => {
    expect(validateGstin(withCheck("28AAPFU0939F1Z")).ok).toBe(true);
    expect(validateGstin(withCheck("97AAPFU0939F1Z")).ok).toBe(true);
  });
});

describe("computeGstinCheckChar", () => {
  it("computes the documented check characters", () => {
    expect(computeGstinCheckChar("27AAPFU0939F1Z")).toBe("V");
    for (const { gstin } of FIXTURE_GSTINS) expect(computeGstinCheckChar(gstin.slice(0, 14))).toBe(gstin[14]);
  });

  it("throws on wrong length or invalid characters", () => {
    expect(() => computeGstinCheckChar("27AAPFU")).toThrow();
    expect(() => computeGstinCheckChar("27AAPFU0939F1#")).toThrow();
  });
});

describe("panFromGstin", () => {
  it("extracts characters 3–12", () => {
    expect(panFromGstin("27AAPFU0939F1ZV")).toBe("AAPFU0939F");
    expect(panFromGstin("27-aapfu0939f-1zv")).toBe("AAPFU0939F");
    expect(panFromGstin("27AAP")).toBeUndefined();
  });
});

describe("gstinHints (live hints while typing)", () => {
  it("shows state and PAN progressively", () => {
    expect(gstinHints("2")).toMatchObject({ display: "2", checksum: "incomplete" });
    expect(gstinHints("2").stateName).toBeUndefined();
    expect(gstinHints("27")).toMatchObject({ display: "27", stateName: "Maharashtra" });
    expect(gstinHints("27AAPFU0939F")).toMatchObject({ display: "27-AAPFU0939F", pan: "AAPFU0939F", checksum: "incomplete" });
  });

  it("reports valid / typo / format at 15 characters", () => {
    expect(gstinHints("27AAPFU0939F1ZV").checksum).toBe("valid");
    expect(gstinHints("27AAPFU0939F1ZW").checksum).toBe("typo");
    expect(gstinHints("27AAPFU0939F1AV").checksum).toBe("format");
  });
});
