import { describe, expect, it } from "vitest";
import { checkBusinessEmail, checkPincodeState, validateEmail, validatePhone, validatePincode } from "../contact";

describe("validatePincode", () => {
  it("accepts fixture pincodes", () => {
    for (const p of ["110001", "560001", "400001"]) expect(validatePincode(p).ok).toBe(true);
  });

  it("rejects empty, non-digit, wrong length and leading zero", () => {
    expect(validatePincode("").code).toBe("PINCODE_REQUIRED");
    expect(validatePincode("11000A").code).toBe("PINCODE_FORMAT");
    expect(validatePincode("11001").code).toBe("PINCODE_LENGTH");
    expect(validatePincode("011001").code).toBe("PINCODE_FORMAT");
  });
});

describe("checkPincodeState (warning)", () => {
  it("passes when the first digit fits the state's postal zone", () => {
    expect(checkPincodeState("110001", "Delhi").ok).toBe(true);
    expect(checkPincodeState("110001", "New Delhi").ok).toBe(true);
    expect(checkPincodeState("560001", "Karnataka").ok).toBe(true);
    expect(checkPincodeState("400001", "Maharashtra").ok).toBe(true);
    expect(checkPincodeState("226001", "Uttar Pradesh").ok).toBe(true);
  });

  it("warns when it doesn't (E6-style address mix-ups)", () => {
    const r = checkPincodeState("400001", "Delhi");
    expect(r.code).toBe("PINCODE_STATE_WARNING");
    expect(r.details.allowedFirstDigits).toEqual([1]);
  });

  it("accepts Army Post Office (9xxxxx) for any state", () => {
    expect(checkPincodeState("901234", "Kerala").ok).toBe(true);
  });

  it("reports an unrecognised state", () => {
    expect(checkPincodeState("110001", "Atlantis").code).toBe("STATE_UNKNOWN");
  });
});

describe("validatePhone", () => {
  it("accepts mobiles in common formats and normalises to +91", () => {
    for (const p of ["9876543210", "+91 98765 43210", "+91-98765-43210", "09876543210", "919876543210"]) {
      const r = validatePhone(p);
      expect(r.ok, p).toBe(true);
      expect(r.details).toMatchObject({ normalized: "+919876543210", kind: "mobile", display: "+91 98765 43210" });
    }
  });

  it("accepts landlines with STD code", () => {
    expect(validatePhone("011 2345 6789").details).toMatchObject({ kind: "landline", normalized: "+911123456789" });
    expect(validatePhone("022-41234567").details.kind).toBe("landline");
  });

  it("accepts STD codes starting 6-8 (e.g. Bengaluru 080) — valid, though the kind label is a best guess", () => {
    const r = validatePhone("080-41234567");
    expect(r.ok).toBe(true);
    expect(r.details.normalized).toBe("+918041234567");
  });

  it("rejects short numbers and letters", () => {
    expect(validatePhone("").code).toBe("PHONE_REQUIRED");
    expect(validatePhone("98765").code).toBe("PHONE_LENGTH");
    expect(validatePhone("98765abc10").code).toBe("PHONE_FORMAT");
  });
});

describe("validateEmail", () => {
  it("accepts valid addresses, lowercases them and extracts the domain", () => {
    const r = validateEmail("  Accounts@GangaFoods.example ");
    expect(r.ok).toBe(true);
    expect(r.details).toMatchObject({ normalized: "accounts@gangafoods.example", domain: "gangafoods.example", isFreeMail: false });
  });

  it("rejects invalid formats", () => {
    for (const e of ["", "no-at-sign", "a@b", "a@@b.com", "a..b@x.com", "a@-x.com"]) {
      expect(validateEmail(e).ok, e).toBe(false);
    }
  });

  it("detects free-mail domains", () => {
    expect(validateEmail("ms.india.vendor@gmail.com").details.isFreeMail).toBe(true);
    expect(validateEmail("x@yahoo.co.in").details.isFreeMail).toBe(true);
  });
});

describe("checkBusinessEmail (review finding for large/strategic vendors on free mail)", () => {
  it("E10: a large vendor on gmail is flagged", () => {
    const r = checkBusinessEmail("ms.india.vendor@gmail.com", { isLargeOrStrategic: true });
    expect(r.ok).toBe(false);
    expect(r.code).toBe("EMAIL_FREE_MAIL_LARGE_VENDOR");
  });

  it("a small vendor on gmail is fine; a large vendor on its own domain is fine", () => {
    expect(checkBusinessEmail("owner@gmail.com", { isLargeOrStrategic: false }).ok).toBe(true);
    expect(checkBusinessEmail("ap@gangafoods.example", { isLargeOrStrategic: true }).ok).toBe(true);
  });

  it("honours a custom free-mail list from rules_config", () => {
    expect(checkBusinessEmail("x@corp.example", { isLargeOrStrategic: true, freeMailDomains: ["corp.example"] }).ok).toBe(false);
  });
});
