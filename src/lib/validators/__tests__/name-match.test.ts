import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { bandForScore, levenshtein, legalFormOf, matchNames, nameSimilarity, normalizeCompanyName } from "../name-match";
import { BHARAT_HOLDERS, BHARAT_LEGAL_NAME } from "./fixtures";

describe("normalizeCompanyName (Section 9.6 step 1)", () => {
  it("strips M/S, punctuation and expands PVT/LTD", () => {
    expect(normalizeCompanyName("M/S BHARAT LOGISTICS PVT. LTD.")).toBe("BHARAT LOGISTICS PRIVATE LIMITED");
    expect(normalizeCompanyName("Messrs. Bharat Logistics Pvt Ltd")).toBe("BHARAT LOGISTICS PRIVATE LIMITED");
    expect(normalizeCompanyName("MS BHARAT LOGISTICS")).toBe("BHARAT LOGISTICS");
  });

  it("expands & and CO, collapses spaces", () => {
    expect(normalizeCompanyName("Rao   &  Sons Co.")).toBe("RAO AND SONS COMPANY");
  });
});

describe("E2: Bharat Logistics holder names land in pass / review / fail with default bands", () => {
  it("(a) 'M/S BHARAT LOGISTICS PVT. LTD.' → pass", () => {
    const r = matchNames(BHARAT_LEGAL_NAME, BHARAT_HOLDERS.a);
    expect(r.details.band).toBe("pass");
    expect(r.code).toBe("NAME_MATCH_PASS");
    expect(r.ok).toBe(true);
    expect(r.details.score).toBeGreaterThanOrEqual(DEFAULT_RULES.name_match.pass_at_or_above);
  });

  it("(b) 'BHARAT LOGISTIC SOLUTIONS' → review", () => {
    const r = matchNames(BHARAT_LEGAL_NAME, BHARAT_HOLDERS.b);
    expect(r.details.band).toBe("review");
    expect(r.code).toBe("NAME_MATCH_REVIEW");
    expect(r.ok).toBe(false);
    expect(r.details.score).toBeGreaterThanOrEqual(DEFAULT_RULES.name_match.review_at_or_above);
    expect(r.details.score).toBeLessThan(DEFAULT_RULES.name_match.pass_at_or_above);
  });

  it("(c) 'RAJESH KUMAR' → fail", () => {
    const r = matchNames(BHARAT_LEGAL_NAME, BHARAT_HOLDERS.c);
    expect(r.details.band).toBe("fail");
    expect(r.code).toBe("NAME_MATCH_FAIL");
    expect(r.details.score).toBeLessThan(DEFAULT_RULES.name_match.review_at_or_above);
  });

  it("gives the reviewer raw + normalised names and the score", () => {
    const r = matchNames(BHARAT_LEGAL_NAME, BHARAT_HOLDERS.a);
    expect(r.details).toMatchObject({
      rawA: BHARAT_LEGAL_NAME,
      rawB: "M/S BHARAT LOGISTICS PVT. LTD.",
      normalizedA: "BHARAT LOGISTICS PRIVATE LIMITED",
      normalizedB: "BHARAT LOGISTICS PRIVATE LIMITED",
      score: 1,
    });
  });
});

describe("nameSimilarity", () => {
  it("F1: SHARMA TRADERS PVT LTD matches the legal name exactly", () => {
    expect(nameSimilarity("Sharma Traders Private Limited", "SHARMA TRADERS PVT LTD")).toBe(1);
  });

  it("ignores a missing legal suffix and word order", () => {
    expect(nameSimilarity(BHARAT_LEGAL_NAME, "BHARAT LOGISTICS")).toBe(1);
    expect(nameSimilarity(BHARAT_LEGAL_NAME, "LOGISTICS BHARAT PVT LTD")).toBe(1);
  });

  it("is symmetric and bounded", () => {
    const pairs: [string, string][] = [
      [BHARAT_LEGAL_NAME, BHARAT_HOLDERS.b],
      ["Nova Supplies Pvt Ltd", "NOVA SUPPLY"],
      ["A", "Completely Different Name Ltd"],
    ];
    for (const [a, b] of pairs) {
      const s = nameSimilarity(a, b);
      expect(s).toBe(nameSimilarity(b, a));
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
    }
  });

  it("tolerates a one-letter typo but not a different business word", () => {
    expect(bandForScore(nameSimilarity(BHARAT_LEGAL_NAME, "BHARATH LOGISTICS PVT LTD"))).toBe("pass");
    expect(bandForScore(nameSimilarity(BHARAT_LEGAL_NAME, "BHARAT TRADERS"))).toBe("fail");
  });

  it("returns 0 for empty input", () => {
    expect(nameSimilarity("", BHARAT_LEGAL_NAME)).toBe(0);
    expect(nameSimilarity(null, null)).toBe(0);
  });
});

describe("bands come from rules_config", () => {
  it("uses admin-configured thresholds", () => {
    const strict = { pass_at_or_above: 0.99, review_at_or_above: 0.9 };
    expect(matchNames(BHARAT_LEGAL_NAME, BHARAT_HOLDERS.b, strict).details.band).toBe("fail");
    const lenient = { pass_at_or_above: 0.8, review_at_or_above: 0.5 };
    expect(matchNames(BHARAT_LEGAL_NAME, BHARAT_HOLDERS.b, lenient).details.band).toBe("pass");
  });

  it("bandForScore boundaries are inclusive at the lower edge", () => {
    expect(bandForScore(0.92)).toBe("pass");
    expect(bandForScore(0.919)).toBe("review");
    expect(bandForScore(0.75)).toBe("review");
    expect(bandForScore(0.749)).toBe("fail");
  });
});

describe("legal-form conflict caps the band at review", () => {
  it("same trading name, LLP vs Private Limited → review, not pass", () => {
    expect(legalFormOf("Bharat Logistics LLP")).toBe("llp");
    expect(legalFormOf(BHARAT_LEGAL_NAME)).toBe("private_limited");
    const r = matchNames(BHARAT_LEGAL_NAME, "Bharat Logistics LLP");
    expect(r.details.score).toBe(1);
    expect(r.details.legalFormConflict).toBe(true);
    expect(r.details.band).toBe("review");
  });

  it("no conflict when one side omits the legal form", () => {
    expect(matchNames(BHARAT_LEGAL_NAME, "BHARAT LOGISTICS").details.legalFormConflict).toBe(false);
  });
});

describe("levenshtein", () => {
  it("computes edit distance", () => {
    expect(levenshtein("LOGISTICS", "LOGISTIC")).toBe(1);
    expect(levenshtein("", "ABC")).toBe(3);
    expect(levenshtein("KITTEN", "SITTING")).toBe(3);
  });
});
