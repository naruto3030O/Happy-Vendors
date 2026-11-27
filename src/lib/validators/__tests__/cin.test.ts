import { describe, expect, it } from "vitest";
import {
  checkCinEntityType,
  checkCinState,
  validateCin,
  validateCinOrLlpin,
  validateLlpin,
  yearsInBusinessFromCin,
} from "../cin";

const NOW = new Date("2026-11-28T00:00:00Z");
const CIN = "U74999DL2015PTC123456";

describe("validateCin", () => {
  it("parses a valid CIN", () => {
    const r = validateCin(CIN, NOW);
    expect(r.ok).toBe(true);
    expect(r.details).toMatchObject({
      listing: "unlisted",
      industryCode: "74999",
      rocState: "DL",
      stateName: "Delhi",
      year: 2015,
      ownership: "PTC",
      ownershipLabel: "Private Limited",
      registrationNumber: "123456",
    });
  });

  it("accepts listed public companies and RoC state aliases", () => {
    expect(validateCin("L17110MH1973PLC019786", NOW).details).toMatchObject({ listing: "listed", stateName: "Maharashtra" });
    expect(validateCin("U72200TG2010PTC070123", NOW).details.stateName).toBe("Telangana");
  });

  it("rejects bad length, pattern, future year, unknown state and ownership", () => {
    expect(validateCin("", NOW).code).toBe("CIN_REQUIRED");
    expect(validateCin("U74999DL2015PTC12345", NOW).code).toBe("CIN_LENGTH");
    expect(validateCin("X74999DL2015PTC123456", NOW).code).toBe("CIN_FORMAT");
    expect(validateCin("U74999DL2030PTC123456", NOW).code).toBe("CIN_YEAR");
    expect(validateCin("U74999ZZ2015PTC123456", NOW).code).toBe("CIN_STATE_UNKNOWN");
    expect(validateCin("U74999DL2015XYZ123456", NOW).code).toBe("CIN_OWNERSHIP_UNKNOWN");
  });
});

describe("validateLlpin", () => {
  it("accepts with or without the hyphen and normalises to AAA-1234", () => {
    expect(validateLlpin("AAB-1234")).toMatchObject({ ok: true, details: { normalized: "AAB-1234" } });
    expect(validateLlpin("aab1234")).toMatchObject({ ok: true, details: { normalized: "AAB-1234" } });
  });

  it("rejects malformed LLPINs", () => {
    expect(validateLlpin("").code).toBe("LLPIN_REQUIRED");
    expect(validateLlpin("AB-12345").code).toBe("LLPIN_FORMAT");
  });
});

describe("validateCinOrLlpin", () => {
  it("routes by entity type", () => {
    expect(validateCinOrLlpin(CIN, "private_limited", NOW).code).toBe("CIN_OK");
    expect(validateCinOrLlpin("AAB-1234", "llp", NOW).code).toBe("LLPIN_OK");
    expect(validateCinOrLlpin("", "partnership", NOW).code).toBe("CIN_NOT_APPLICABLE");
    expect(validateCinOrLlpin("AAB-1234", "private_limited", NOW).ok).toBe(false);
  });
});

describe("CIN cross-checks (warnings)", () => {
  it("compares CIN state letters with the address state", () => {
    expect(checkCinState(CIN, "New Delhi").code).toBe("CIN_STATE_OK");
    const r = checkCinState(CIN, "Maharashtra");
    expect(r.code).toBe("CIN_STATE_MISMATCH");
    expect(r.details).toEqual({ cinState: "Delhi", addressState: "Maharashtra" });
  });

  it("compares CIN ownership with entity type", () => {
    expect(checkCinEntityType(CIN, "private_limited").ok).toBe(true);
    expect(checkCinEntityType(CIN, "public_limited").code).toBe("CIN_ENTITY_MISMATCH");
    expect(checkCinEntityType(CIN, "partnership").code).toBe("CIN_NOT_APPLICABLE");
  });

  it("years in business from the CIN year (priority scoring)", () => {
    expect(yearsInBusinessFromCin(CIN, NOW)).toBe(11);
    expect(yearsInBusinessFromCin("garbage", NOW)).toBeUndefined();
  });
});
