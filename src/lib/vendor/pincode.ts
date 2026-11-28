/**
 * PIN code → city + state for the address autofill (Section 16). Uses the public India Post API
 * (api.postalpincode.in) with a short timeout, then a small offline table of the fixture PIN codes,
 * so the demo never depends on it. A miss only means "no autofill", never an error for the vendor.
 */
export type PincodeInfo = { pincode: string; city: string; state: string; source: "india-post" | "fallback" };

export const PINCODE_FALLBACK: Record<string, Omit<PincodeInfo, "source">> = {
  "110001": { pincode: "110001", city: "New Delhi", state: "Delhi" },
  "110020": { pincode: "110020", city: "New Delhi", state: "Delhi" },
  "110028": { pincode: "110028", city: "New Delhi", state: "Delhi" },
  "226001": { pincode: "226001", city: "Lucknow", state: "Uttar Pradesh" },
  "302001": { pincode: "302001", city: "Jaipur", state: "Rajasthan" },
  "382330": { pincode: "382330", city: "Ahmedabad", state: "Gujarat" },
  "400001": { pincode: "400001", city: "Mumbai", state: "Maharashtra" },
  "400069": { pincode: "400069", city: "Mumbai", state: "Maharashtra" },
  "560001": { pincode: "560001", city: "Bengaluru", state: "Karnataka" },
  "560103": { pincode: "560103", city: "Bengaluru", state: "Karnataka" },
  "600018": { pincode: "600018", city: "Chennai", state: "Tamil Nadu" },
};

const cache = new Map<string, PincodeInfo | null>();

export async function lookupPincode(pin: string, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<PincodeInfo | null> {
  if (!/^[1-9]\d{5}$/.test(pin)) return null;
  if (cache.has(pin)) return cache.get(pin)!;
  let out: PincodeInfo | null = null;
  try {
    const res = await (opts.fetchImpl ?? fetch)(`https://api.postalpincode.in/pincode/${pin}`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 3000) });
    const j = (await res.json()) as { Status?: string; PostOffice?: { District?: string; State?: string; Block?: string }[] | null }[];
    const po = j?.[0]?.Status === "Success" ? j[0].PostOffice?.[0] : undefined;
    if (po?.State) out = { pincode: pin, city: po.District ?? po.Block ?? "", state: po.State, source: "india-post" };
  } catch {
    // fall through to the offline table
  }
  if (!out && PINCODE_FALLBACK[pin]) out = { ...PINCODE_FALLBACK[pin], source: "fallback" };
  cache.set(pin, out);
  return out;
}
