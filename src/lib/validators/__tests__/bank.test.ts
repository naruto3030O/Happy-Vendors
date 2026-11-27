import { describe, expect, it } from "vitest";
import { bankNameForIfsc, maskAccountNumber, validateAccountNumber, validateIfsc } from "../bank";

describe("validateIfsc", () => {
  it("accepts the F1 IFSC and names the bank from its code", () => {
    const r = validateIfsc("HDFC0000123");
    expect(r.ok).toBe(true);
    expect(r.details).toMatchObject({ bankCode: "HDFC", branchCode: "000123", bankName: "HDFC Bank" });
  });

  it("accepts unknown-but-well-formed bank codes", () => {
    const r = validateIfsc("ZZZZ0AB12CD");
    expect(r.ok).toBe(true);
    expect(r.details.bankName).toBeUndefined();
  });

  it("normalises pasted lowercase input with spaces", () => {
    expect(validateIfsc(" hdfc 0000 123 ").ok).toBe(true);
  });

  it("rejects wrong length and a non-zero 5th character", () => {
    expect(validateIfsc("").code).toBe("IFSC_REQUIRED");
    expect(validateIfsc("HDFC000012").code).toBe("IFSC_LENGTH");
    expect(validateIfsc("HDFC1000123").code).toBe("IFSC_FORMAT");
  });

  it("suggests 0 (zero) when the letter O is typed as the 5th character", () => {
    const r = validateIfsc("HDFCO000123");
    expect(r.code).toBe("IFSC_FORMAT");
    expect(r.details.confusables?.[0]).toMatchObject({ index: 4, found: "O", suggestion: "0" });
  });

  it("bankNameForIfsc maps codes for the E14 cheque-vs-IFSC comparison", () => {
    expect(bankNameForIfsc("SBIN0001234")).toBe("State Bank of India");
    expect(bankNameForIfsc("hdfc0000123")).toBe("HDFC Bank");
  });
});

describe("validateAccountNumber", () => {
  it("accepts 9–18 digits and masks to last 4", () => {
    const r = validateAccountNumber("50100123454821");
    expect(r.ok).toBe(true);
    expect(r.details).toMatchObject({ last4: "4821", masked: "•••• 4821", length: 14 });
    expect(validateAccountNumber("123456789").ok).toBe(true);
    expect(validateAccountNumber("123456789012345678").ok).toBe(true);
  });

  it("strips spaces/hyphens but rejects letters", () => {
    expect(validateAccountNumber("5010 0123-4548 21").ok).toBe(true);
    expect(validateAccountNumber("50100I2345482I").code).toBe("ACCOUNT_FORMAT");
  });

  it("rejects too short / too long / empty", () => {
    expect(validateAccountNumber("12345678").code).toBe("ACCOUNT_LENGTH");
    expect(validateAccountNumber("1234567890123456789").code).toBe("ACCOUNT_LENGTH");
    expect(validateAccountNumber("").code).toBe("ACCOUNT_REQUIRED");
  });

  it("requires the confirmation to match when given", () => {
    expect(validateAccountNumber("50100123454821", "50100123454821").ok).toBe(true);
    expect(validateAccountNumber("50100123454821", "50100123454812").code).toBe("ACCOUNT_CONFIRM_MISMATCH");
    expect(validateAccountNumber("50100123454821", "").code).toBe("ACCOUNT_CONFIRM_MISMATCH");
  });

  it("maskAccountNumber never reveals more than 4 digits", () => {
    expect(maskAccountNumber("50100123454821")).toBe("•••• 4821");
    expect(maskAccountNumber("12")).toBe("••••");
  });
});
