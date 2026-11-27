import type { SupabaseClient } from "@supabase/supabase-js";
import { GST_REGISTRY_SEED, STRATEGIC_PARTNERS_SEED } from "./definitions";

/** Upsert the simulated GST registry and strategic partners (Section 18). Idempotent. */
export async function seedReferenceData(db: SupabaseClient) {
  const { error: e1 } = await db.from("gst_registry_mock").upsert(GST_REGISTRY_SEED, { onConflict: "gstin" });
  if (e1) throw new Error(`gst_registry_mock: ${e1.message}`);
  const { error: e2 } = await db.from("strategic_partners").upsert(STRATEGIC_PARTNERS_SEED, { onConflict: "gstin" });
  if (e2) throw new Error(`strategic_partners: ${e2.message}`);
  return { registry: GST_REGISTRY_SEED.length, partners: STRATEGIC_PARTNERS_SEED.length };
}
