/**
 * Readable long numbers (display only — values are always stored without spaces).
 * Any long ID or number is shown in groups of 4 from the left: 7197 8271 6129, HDFC 0000 123,
 * +91 9876 5432 10. PAN stays as one word (10 characters, read as a unit); GSTIN keeps its
 * meaningful grouping 27-AAPFU0939F-1ZV (state – PAN – entity/Z/check).
 */
export function group4(value: string | null | undefined): string {
  const s = String(value ?? "").replace(/[\s-]/g, "");
  return s.replace(/(.{4})(?=.)/g, "$1 ");
}

/** Indian phone for display: +91 9876 5432 10 (landlines with an STD code are grouped the same way). */
export function phoneDisplay(value: string | null | undefined): string {
  const d = String(value ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return d ? `+91 ${group4(d)}` : "";
}

/** Bank account for display: only the last 4 digits are ever known to the UI. */
export const maskedAccount = (last4: string | null | undefined) => (last4 ? `XXXX XXXX ${last4}` : "");

/**
 * CIN grouped by meaning: U 15122 KA 2019 PTC 128455 (listing · industry · state · year ·
 * ownership · number). An LLPIN (AAB-1234) or anything else is shown as typed.
 */
export function cinDisplay(value: string | null | undefined): string {
  const v = String(value ?? "").replace(/\s/g, "").toUpperCase();
  const m = v.match(/^([LU])(\d{5})([A-Z]{2})(\d{4})([A-Z]{3})(\d{6})$/);
  return m ? m.slice(1).join(" ") : v;
}
