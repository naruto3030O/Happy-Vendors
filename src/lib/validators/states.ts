/**
 * Indian states / union territories with every identifier we need to cross-check:
 *  - gst:      2-digit GST state code (first two chars of a GSTIN)
 *  - roc:      Registrar-of-Companies state letters used inside a CIN (with known aliases)
 *  - pinFirst: allowed first digit(s) of a 6-digit PIN code (postal zones)
 *
 * Postal zones: 1 North (DL HR PB HP JK CH LA) · 2 UP/UK · 3 RJ GJ DNH-DD · 4 MH GA MP CG ·
 * 5 AP TS KA · 6 TN KL PY LD · 7 WB OD AS NE SK AN · 8 BR JH · 9 Army Post Office.
 */
export type StateInfo = {
  gst: string;
  name: string;
  aliases: string[];
  roc: string[];
  pinFirst: number[];
};

export const STATES: StateInfo[] = [
  { gst: "01", name: "Jammu and Kashmir", aliases: ["J&K", "JAMMU & KASHMIR"], roc: ["JK"], pinFirst: [1] },
  { gst: "02", name: "Himachal Pradesh", aliases: ["HP"], roc: ["HP"], pinFirst: [1] },
  { gst: "03", name: "Punjab", aliases: [], roc: ["PB"], pinFirst: [1] },
  { gst: "04", name: "Chandigarh", aliases: [], roc: ["CH"], pinFirst: [1] },
  { gst: "05", name: "Uttarakhand", aliases: ["UTTARANCHAL"], roc: ["UR", "UT"], pinFirst: [2] },
  { gst: "06", name: "Haryana", aliases: [], roc: ["HR"], pinFirst: [1] },
  { gst: "07", name: "Delhi", aliases: ["NEW DELHI", "NCT OF DELHI", "NATIONAL CAPITAL TERRITORY OF DELHI"], roc: ["DL"], pinFirst: [1] },
  { gst: "08", name: "Rajasthan", aliases: [], roc: ["RJ"], pinFirst: [3] },
  { gst: "09", name: "Uttar Pradesh", aliases: ["UP"], roc: ["UP"], pinFirst: [2] },
  { gst: "10", name: "Bihar", aliases: [], roc: ["BR"], pinFirst: [8] },
  { gst: "11", name: "Sikkim", aliases: [], roc: ["SK"], pinFirst: [7] },
  { gst: "12", name: "Arunachal Pradesh", aliases: [], roc: ["AR"], pinFirst: [7] },
  { gst: "13", name: "Nagaland", aliases: [], roc: ["NL"], pinFirst: [7] },
  { gst: "14", name: "Manipur", aliases: [], roc: ["MN"], pinFirst: [7] },
  { gst: "15", name: "Mizoram", aliases: [], roc: ["MZ"], pinFirst: [7] },
  { gst: "16", name: "Tripura", aliases: [], roc: ["TR"], pinFirst: [7] },
  { gst: "17", name: "Meghalaya", aliases: [], roc: ["ML"], pinFirst: [7] },
  { gst: "18", name: "Assam", aliases: [], roc: ["AS"], pinFirst: [7] },
  { gst: "19", name: "West Bengal", aliases: ["WB"], roc: ["WB"], pinFirst: [7] },
  { gst: "20", name: "Jharkhand", aliases: [], roc: ["JH"], pinFirst: [8] },
  { gst: "21", name: "Odisha", aliases: ["ORISSA"], roc: ["OR", "OD"], pinFirst: [7] },
  { gst: "22", name: "Chhattisgarh", aliases: ["CHATTISGARH"], roc: ["CT", "CG"], pinFirst: [4] },
  { gst: "23", name: "Madhya Pradesh", aliases: ["MP"], roc: ["MP"], pinFirst: [4] },
  { gst: "24", name: "Gujarat", aliases: [], roc: ["GJ"], pinFirst: [3] },
  { gst: "26", name: "Dadra and Nagar Haveli and Daman and Diu", aliases: ["DADRA AND NAGAR HAVELI", "DAMAN AND DIU", "DAMAN & DIU", "DADRA & NAGAR HAVELI"], roc: ["DN", "DD"], pinFirst: [3] },
  { gst: "27", name: "Maharashtra", aliases: [], roc: ["MH"], pinFirst: [4] },
  { gst: "29", name: "Karnataka", aliases: [], roc: ["KA"], pinFirst: [5] },
  { gst: "30", name: "Goa", aliases: [], roc: ["GA"], pinFirst: [4] },
  { gst: "31", name: "Lakshadweep", aliases: [], roc: ["LD"], pinFirst: [6] },
  { gst: "32", name: "Kerala", aliases: [], roc: ["KL"], pinFirst: [6] },
  { gst: "33", name: "Tamil Nadu", aliases: ["TN"], roc: ["TN"], pinFirst: [6] },
  { gst: "34", name: "Puducherry", aliases: ["PONDICHERRY"], roc: ["PY"], pinFirst: [6] },
  { gst: "35", name: "Andaman and Nicobar Islands", aliases: ["ANDAMAN & NICOBAR ISLANDS", "ANDAMAN AND NICOBAR"], roc: ["AN"], pinFirst: [7] },
  { gst: "36", name: "Telangana", aliases: [], roc: ["TG", "TS"], pinFirst: [5] },
  { gst: "37", name: "Andhra Pradesh", aliases: ["AP"], roc: ["AP"], pinFirst: [5] },
  { gst: "38", name: "Ladakh", aliases: [], roc: ["LA"], pinFirst: [1] },
];

/**
 * GST codes that exist but are not a current state of residence:
 * 25 (old Daman & Diu, merged into 26), 28 (old Andhra Pradesh), 97 (Other Territory),
 * 99 (Centre Jurisdiction). Accepted as valid GSTIN prefixes; mapped where possible.
 */
export const LEGACY_GST_CODES: Record<string, { name: string; mapsTo?: string }> = {
  "25": { name: "Daman and Diu (pre-2020)", mapsTo: "26" },
  "28": { name: "Andhra Pradesh (pre-2014)", mapsTo: "37" },
  "97": { name: "Other Territory" },
  "99": { name: "Centre Jurisdiction" },
};

const byGst = new Map(STATES.map((s) => [s.gst, s]));

function key(s: string) {
  return s.toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z]/g, " ").replace(/\s+/g, " ").trim();
}

const byName = new Map<string, StateInfo>();
for (const s of STATES) {
  for (const n of [s.name, ...s.aliases]) byName.set(key(n), s);
}

/** Look up a state by GST code ("07"). Legacy codes resolve to their successor. */
export function stateByGstCode(code: string): StateInfo | undefined {
  return byGst.get(code) ?? (LEGACY_GST_CODES[code]?.mapsTo ? byGst.get(LEGACY_GST_CODES[code].mapsTo!) : undefined);
}

export function gstStateName(code: string): string | undefined {
  return byGst.get(code)?.name ?? LEGACY_GST_CODES[code]?.name;
}

/** Look up a state from free text: a name ("Maharashtra", "New Delhi"), alias, or GST code. */
export function findState(input: string | null | undefined): StateInfo | undefined {
  if (!input) return undefined;
  const trimmed = input.trim();
  if (/^\d{2}$/.test(trimmed)) return stateByGstCode(trimmed);
  return byName.get(key(trimmed));
}

export function stateByRocCode(roc: string): StateInfo | undefined {
  const r = roc.toUpperCase();
  return STATES.find((s) => s.roc.includes(r));
}

/** Two state references (name, alias or code) point at the same state. */
export function sameState(a: string | null | undefined, b: string | null | undefined): boolean | undefined {
  const sa = findState(a);
  const sb = findState(b);
  if (!sa || !sb) return undefined;
  return sa.gst === sb.gst;
}
