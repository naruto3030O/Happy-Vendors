/**
 * The active admin configuration, read server-side (service role). Same merge the pipeline uses:
 * code defaults overlaid with the active rules_config, so the wizard and the pipeline agree.
 */
import { DEFAULT_RULES } from "./defaults";
import { mergeRules } from "@/lib/pipeline/orchestrator";
import type { Db, Rules } from "@/lib/pipeline/types";

export async function loadActiveRules(db: Db): Promise<{ rules: Rules; version: number | null }> {
  const { data } = await db.from("rules_config").select("version, data").eq("is_active", true).maybeSingle();
  return { rules: mergeRules(DEFAULT_RULES as unknown as Record<string, unknown>, data?.data) as Rules, version: data?.version ?? null };
}

export { parseSettings, type AppSettings, type SessionPolicy } from "./settings";
