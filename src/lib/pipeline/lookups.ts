/**
 * External lookups used by the registry stage.
 *  - IFSC: Razorpay's public IFSC API (real data), with a local fallback list so the demo
 *    never breaks when the API is down (CLAUDE.md Section 17).
 *  - GST: the SIMULATED registry table gst_registry_mock (Assumption 3). Same shape a real GSP
 *    adapter would return, so swapping it is one function.
 */
import type { Db } from "./types";

export type IfscInfo = { ifsc: string; bank: string; branch: string; city?: string; source: "razorpay" | "fallback" };

export type IfscLookup =
  | { status: "found"; info: IfscInfo }
  | { status: "not_found"; source: "razorpay" }
  | { status: "unavailable"; error: string };

/** Fixture IFSCs, mirroring what the live Razorpay API returned for them (checked 2026-11-28). */
export const IFSC_FALLBACK: Record<string, Omit<IfscInfo, "source">> = {
  HDFC0000123: { ifsc: "HDFC0000123", bank: "HDFC Bank", branch: "MADURAI - TAMIL NADU", city: "MADURAI" },
  SBIN0001234: { ifsc: "SBIN0001234", bank: "State Bank of India", branch: "HAJIGANJ", city: "PATNA" },
  ICIC0000004: { ifsc: "ICIC0000004", bank: "ICICI Bank", branch: "MUMBAINARIMAN POINT", city: "GREATER BOMBAY" },
  UTIB0000006: { ifsc: "UTIB0000006", bank: "Axis Bank", branch: "CHENNAI", city: "CHENNAI" },
  // Phase 5 fixtures (checked against Razorpay 2026-11-28)
  KKBK0000424: { ifsc: "KKBK0000424", bank: "Kotak Mahindra Bank", branch: "KORAMANGALA", city: "BANGALORE URBAN" },
  HDFC0000053: { ifsc: "HDFC0000053", bank: "HDFC Bank", branch: "BANGALORE - KORAMANGALAM", city: "BANGALORE URBAN" },
  HDFC0000002: { ifsc: "HDFC0000002", bank: "HDFC Bank", branch: "MUMBAI - KHAR WEST", city: "GREATER MUMBAI" },
  HDFC0000054: { ifsc: "HDFC0000054", bank: "HDFC Bank", branch: "ASHOK MARG C SCHEME", city: "JAIPUR" },
  SBIN0000125: { ifsc: "SBIN0000125", bank: "State Bank of India", branch: "LUCKNOW MAIN BR.", city: "LUCKNOW" },
  UTIB0000003: { ifsc: "UTIB0000003", bank: "Axis Bank", branch: "AHMEDABAD BRANCH", city: "AHMEDABAD" },
  UTIB0000009: { ifsc: "UTIB0000009", bank: "Axis Bank", branch: "BANGALORE", city: "BANGALORE URBAN" },
};

export async function lookupIfsc(ifsc: string, opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<IfscLookup> {
  const code = ifsc.toUpperCase();
  const f = opts.fetchImpl ?? fetch;
  try {
    const res = await f(`https://ifsc.razorpay.com/${encodeURIComponent(code)}`, {
      signal: AbortSignal.timeout(opts.timeoutMs ?? 4000),
      headers: { Accept: "application/json" },
    });
    if (res.status === 404) {
      // The live API is authoritative for "doesn't exist" — but keep demo IFSCs working.
      const fb = IFSC_FALLBACK[code];
      return fb ? { status: "found", info: { ...fb, source: "fallback" } } : { status: "not_found", source: "razorpay" };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { IFSC?: string; BANK?: string; BRANCH?: string; CITY?: string };
    if (!j.BANK) throw new Error("Unexpected response");
    return { status: "found", info: { ifsc: j.IFSC ?? code, bank: j.BANK, branch: j.BRANCH ?? "", city: j.CITY, source: "razorpay" } };
  } catch (e) {
    const fb = IFSC_FALLBACK[code];
    if (fb) return { status: "found", info: { ...fb, source: "fallback" } };
    return { status: "unavailable", error: e instanceof Error ? e.message : String(e) };
  }
}

export type RegistryRecord = {
  gstin: string;
  legal_name: string;
  trade_name: string | null;
  status: "Active" | "Cancelled" | "Suspended";
  state_code: string;
  registration_date: string | null;
};

export type RegistryLookup =
  | { status: "found"; record: RegistryRecord }
  | { status: "not_found" }
  | { status: "unavailable"; error: string };

export async function lookupGstRegistry(db: Db, gstin: string): Promise<RegistryLookup> {
  const { data, error } = await db
    .from("gst_registry_mock")
    .select("gstin, legal_name, trade_name, status, state_code, registration_date")
    .eq("gstin", gstin.toUpperCase())
    .maybeSingle();
  if (error) return { status: "unavailable", error: error.message };
  return data ? { status: "found", record: data as RegistryRecord } : { status: "not_found" };
}

/** Compare a bank name printed on a cheque with the IFSC bank ("HDFC BANK LTD" ≈ "HDFC Bank"). */
export function sameBank(a: string, b: string): boolean {
  const words = (s: string) =>
    s
      .toUpperCase()
      .replace(/&/g, " AND ")
      .replace(/[^A-Z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((w) => w && !["THE", "LTD", "LIMITED"].includes(w));
  const wa = words(a);
  const wb = words(b);
  if (!wa.length || !wb.length) return false;
  // Exact match ignoring "Ltd"/"Limited"/"The" and punctuation: "HDFC BANK LTD" = "HDFC Bank".
  if (wa.join(" ") === wb.join(" ")) return true;
  // Acronym of the full name ("State Bank of India" → SBI) vs a short name ("SBI" / "SBI Bank").
  const acronym = (w: string[]) => w.filter((x) => x !== "OF" && x !== "AND").map((x) => x[0]).join("");
  const short = (w: string[]) => w.filter((x) => x !== "BANK").join("");
  return (wa.length >= 3 && acronym(wa) === short(wb)) || (wb.length >= 3 && acronym(wb) === short(wa));
}
