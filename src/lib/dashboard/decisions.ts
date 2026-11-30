import type { Db } from "@/lib/pipeline/types";

export type FinalDecision = { by: string | null; at: string | null; automatic: boolean };

/**
 * Who decided each vendor and when, for the run lists' "Decided by <name> · <date>" line.
 * A vendor approved with no human review was approved automatically (clean application).
 * Three small queries for the whole list; reads through the caller's session (staff RLS).
 */
export async function loadFinalDecisions(db: Db, vendorIds: string[]): Promise<Record<string, FinalDecision>> {
  const ids = [...new Set(vendorIds)].filter(Boolean);
  if (!ids.length) return {};
  const { data: subs } = await db.from("submissions").select("id, vendor_id").in("vendor_id", ids);
  const subToVendor = new Map((subs ?? []).map((s) => [s.id as string, s.vendor_id as string]));
  if (!subToVendor.size) return {};
  const { data: runs } = await db.from("runs").select("id, submission_id, decision, finished_at").in("submission_id", [...subToVendor.keys()]);
  const runToVendor = new Map((runs ?? []).map((r) => [r.id as string, subToVendor.get(r.submission_id as string)!]));
  const { data: reviews } = runToVendor.size
    ? await db.from("reviews").select("run_id, reviewer_id, created_at").in("run_id", [...runToVendor.keys()]).order("created_at", { ascending: false })
    : { data: [] };
  const reviewerIds = [...new Set((reviews ?? []).map((r) => r.reviewer_id as string))];
  const { data: people } = reviewerIds.length ? await db.from("profiles").select("id, full_name").in("id", reviewerIds) : { data: [] };
  const name = new Map((people ?? []).map((p) => [p.id as string, (p.full_name as string | null) ?? null]));

  const out: Record<string, FinalDecision> = {};
  for (const r of reviews ?? []) {
    const v = runToVendor.get(r.run_id as string);
    if (v && !out[v]) out[v] = { by: name.get(r.reviewer_id as string) ?? null, at: r.created_at as string, automatic: false };
  }
  for (const r of runs ?? []) {
    const v = runToVendor.get(r.id as string)!;
    if (!out[v] && r.decision === "approved") out[v] = { by: null, at: (r.finished_at as string | null) ?? null, automatic: true };
  }
  return out;
}
