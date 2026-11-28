/**
 * Admin configuration with versions (Section 11 "every save creates a new config version; each run
 * records which version it used; admin can view diff and roll back").
 *
 *  - rules_config and checklist_config: a new row per save, exactly one active.
 *  - settings (security, autonomy, SLA, demo mode) and the strategic-partner list: the live tables
 *    plus a full snapshot per save in config_versions.
 *  - "Restore" saves an old version's content as a NEW version, so history stays linear and every
 *    run's recorded version keeps pointing at what it actually used.
 * Every save is audited with before / after. Inputs are validated with Zod on the server.
 */
import { z } from "zod";
import { DEFAULT_RULES, DEFAULT_SETTINGS } from "./defaults";
import type { Db } from "@/lib/pipeline/types";
import { GSTIN_REGEX } from "@/lib/validators";

export type Change = { path: string; before: unknown; after: unknown };

/** Leaf-level differences between two JSON values ("name_match.pass_at_or_above: 0.92 → 0.9"). */
export function diffJson(a: unknown, b: unknown, path = ""): Change[] {
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (isObj(a) && isObj(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    return keys.flatMap((k) => diffJson(a[k], b[k], path ? `${path}.${k}` : k));
  }
  if (Array.isArray(a) && Array.isArray(b) && a.every((x) => !isObj(x)) && b.every((x) => !isObj(x))) {
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path, before: a, after: b }];
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const n = Math.max(a.length, b.length);
    return Array.from({ length: n }, (_, i) => diffJson(a[i], b[i], `${path}[${i}]`)).flat();
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path, before: a ?? null, after: b ?? null }];
}

// ───────────────────────────────────────────────────────────── validation

const SEVERITY = z.enum(["info", "fixable", "review", "blocker"]);
const SLOT = z.enum(["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate", "msme_certificate", "other"]);
const ENTITY = z.enum(["private_limited", "public_limited", "llp", "partnership", "proprietorship"]);

export const RulesSchema = z
  .object({
    name_match: z
      .object({ pass_at_or_above: z.number().min(0).max(1), review_at_or_above: z.number().min(0).max(1) })
      .refine((v) => v.review_at_or_above <= v.pass_at_or_above, "The review band must start at or below the pass band."),
    required_documents: z.record(ENTITY, z.array(SLOT)),
    severity: z.record(z.string(), SEVERITY),
    quality: z.object({ blur_min: z.number().min(0), min_dimension_px: z.number().int().min(0), dark_mean_max: z.number().min(0).max(255) }),
    ai: z.object({ low_confidence_below: z.number().min(0).max(1), wrong_slot_min_confidence: z.number().min(0).max(1) }),
    pending: z.object({ expiry_days: z.number().int().min(1), reminder_days: z.array(z.number().int().min(1)) }),
    large_vendor_spend_inr: z.number().min(0),
    protected_brand_names: z.array(z.string().min(2)),
    free_mail_domains: z.array(z.string().min(3)),
    critical_categories: z.array(z.string().trim().min(2)),
    invites: z.object({ urgent_within_days: z.number().int().min(0).max(60), spend_confirm_above_inr: z.number().min(0), expiry_days: z.number().int().min(1).max(90) }),
    priority_weights: z
      .object({
        need_by: z.object({ max: z.number().min(0).max(100), bands_days: z.array(z.object({ within: z.number().int().min(0), points: z.number().min(0).max(100) })) }),
        critical_category: z.number().min(0).max(100),
        no_approved_vendor_in_category: z.number().min(0).max(100),
        strategic_partner: z.number().min(0).max(100),
        annual_spend: z.object({ max: z.number().min(0).max(100), bands_inr: z.array(z.object({ below: z.number().nullable(), points: z.number().min(0) })) }),
        msme_micro_small: z.number().min(0).max(100),
        aging: z.object({ points_per_hour: z.number().min(0), max: z.number().min(0).max(100) }),
        high_tier_at_or_above: z.number().min(0).max(100),
      })
      .passthrough(),
  })
  .passthrough();

export const ChecklistSchema = z
  .array(
    z.object({
      key: z.string().regex(/^[a-z0-9_]{2,50}$/, "Item keys are lowercase letters, digits and _."),
      label: z.string().trim().min(2).max(120),
      required: z.boolean(),
      applies_when: z.object({ entity_types: z.array(ENTITY).min(1) }).nullable(),
    }),
  )
  .min(1, "Keep at least one checklist item.")
  .refine((items) => new Set(items.map((i) => i.key)).size === items.length, "Two items have the same key.");

export const SettingsSchema = z.object({
  session_policy: z.object({
    idle_timeout_minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    require_relogin_every_session: z.boolean(),
    step_up_before_decision: z.boolean(),
    allowed_staff_email_domain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Enter a domain like happyvendors.in")
      .nullable(),
  }),
  autonomy_level: z.enum(["assist", "auto_clean"]),
  sla_hours: z.object({ tier1: z.number().min(1).max(720), high: z.number().min(1).max(720), standard: z.number().min(1).max(720) }),
  demo_mode: z.boolean(),
});
export type SettingsDoc = z.infer<typeof SettingsSchema>;
export const SETTINGS_KEYS = Object.keys(SettingsSchema.shape) as (keyof SettingsDoc)[];

export const PartnersSchema = z
  .array(
    z.object({
      legal_name: z.string().trim().min(3).max(200),
      gstin: z.string().trim().toUpperCase().regex(GSTIN_REGEX, "Not a valid GSTIN format."),
      verified_domain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Enter a domain like gangafoods.in"),
      tier: z.enum(["tier1", "tier2"]),
    }),
  )
  .refine((list) => new Set(list.map((p) => p.gstin)).size === list.length, "The same GSTIN is listed twice.");
export type Partner = z.infer<typeof PartnersSchema>[number];

export function firstIssue(e: z.ZodError): string {
  const i = e.issues[0];
  return `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`;
}

async function audit(db: Db, actorId: string, action: string, before: unknown, after: unknown, entityId: string | null = null) {
  await db.from("audit_log").insert({ actor_id: actorId, actor_role: "admin", action, entity: "config", entity_id: entityId, before, after });
}

// ───────────────────────────────────────────────────────────── rules / checklist

type VersionRow = { version: number; created_by: string | null; created_at: string; is_active?: boolean };

export async function ruleVersions(db: Db) {
  const { data } = await db.from("rules_config").select("version, data, created_by, created_at, is_active").order("version", { ascending: false });
  return (data ?? []) as (VersionRow & { data: Record<string, unknown> })[];
}
export async function checklistVersions(db: Db) {
  const { data } = await db.from("checklist_config").select("version, items, created_by, created_at, is_active").order("version", { ascending: false });
  return (data ?? []) as (VersionRow & { items: unknown[] })[];
}

async function nextVersion(db: Db, table: "rules_config" | "checklist_config") {
  const { data } = await db.from(table).select("version").order("version", { ascending: false }).limit(1).maybeSingle();
  return (data?.version ?? 0) + 1;
}

export async function saveRules(db: Db, actorId: string, data: unknown, note = "rules.saved"): Promise<{ version: number }> {
  const parsed = RulesSchema.safeParse(data);
  if (!parsed.success) throw new Error(firstIssue(parsed.error));
  const { data: active } = await db.from("rules_config").select("version, data").eq("is_active", true).maybeSingle();
  const version = await nextVersion(db, "rules_config");
  // Only one active row is allowed (unique partial index): switch the old one off first.
  await db.from("rules_config").update({ is_active: false }).eq("is_active", true);
  const { error } = await db.from("rules_config").insert({ version, data: parsed.data, created_by: actorId, is_active: true });
  if (error) {
    if (active) await db.from("rules_config").update({ is_active: true }).eq("version", active.version);
    throw new Error(`Could not save the rules: ${error.message}`);
  }
  await audit(db, actorId, note, { version: active?.version ?? null, changes: diffJson(active?.data ?? DEFAULT_RULES, parsed.data) }, { version }, String(version));
  return { version };
}

export async function saveChecklist(db: Db, actorId: string, items: unknown, note = "checklist.saved"): Promise<{ version: number }> {
  const parsed = ChecklistSchema.safeParse(items);
  if (!parsed.success) throw new Error(firstIssue(parsed.error));
  const { data: active } = await db.from("checklist_config").select("version, items").eq("is_active", true).maybeSingle();
  const version = await nextVersion(db, "checklist_config");
  await db.from("checklist_config").update({ is_active: false }).eq("is_active", true);
  const { error } = await db.from("checklist_config").insert({ version, items: parsed.data, created_by: actorId, is_active: true });
  if (error) {
    if (active) await db.from("checklist_config").update({ is_active: true }).eq("version", active.version);
    throw new Error(`Could not save the checklist: ${error.message}`);
  }
  await audit(db, actorId, note, { version: active?.version ?? null, changes: diffJson(active?.items ?? [], parsed.data) }, { version }, String(version));
  return { version };
}

// ───────────────────────────────────────────────────────────── settings / partners (snapshots)

export async function currentSettings(db: Db): Promise<SettingsDoc> {
  const { data } = await db.from("settings").select("key, value").in("key", SETTINGS_KEYS);
  const map = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const d = DEFAULT_SETTINGS as unknown as SettingsDoc;
  return {
    session_policy: { ...d.session_policy, ...(map.session_policy ?? {}) },
    autonomy_level: map.autonomy_level ?? d.autonomy_level,
    sla_hours: { ...d.sla_hours, ...(map.sla_hours ?? {}) },
    demo_mode: map.demo_mode ?? d.demo_mode,
  };
}

export async function currentPartners(db: Db): Promise<Partner[]> {
  const { data } = await db.from("strategic_partners").select("legal_name, gstin, verified_domain, tier").order("legal_name");
  return (data ?? []) as Partner[];
}

export async function snapshots(db: Db, kind: "settings" | "strategic_partners") {
  const { data } = await db.from("config_versions").select("version, data, created_by, created_at").eq("kind", kind).order("version", { ascending: false });
  return (data ?? []) as (VersionRow & { data: unknown })[];
}

/** Insert the next snapshot; the very first save also records what was there before as v1. */
async function snapshot(db: Db, kind: "settings" | "strategic_partners", before: unknown, after: unknown, actorId: string): Promise<number> {
  const existing = await snapshots(db, kind);
  let version = existing[0]?.version ?? 0;
  if (!existing.length) {
    await db.from("config_versions").insert({ kind, version: 1, data: before, created_by: null });
    version = 1;
  }
  version++;
  const { error } = await db.from("config_versions").insert({ kind, version, data: after, created_by: actorId });
  if (error) throw new Error(`Could not record the version: ${error.message}`);
  return version;
}

export async function saveSettings(db: Db, actorId: string, doc: unknown): Promise<{ version: number; changes: Change[] }> {
  const parsed = SettingsSchema.safeParse(doc);
  if (!parsed.success) throw new Error(firstIssue(parsed.error));
  const before = await currentSettings(db);
  const changes = diffJson(before, parsed.data);
  if (!changes.length) throw new Error("Nothing changed.");
  const rows = SETTINGS_KEYS.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(parsed.data[k])).map((key) => ({ key, value: parsed.data[key] }));
  const { error } = await db.from("settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(`Could not save settings: ${error.message}`);
  const version = await snapshot(db, "settings", before, parsed.data, actorId);
  await audit(db, actorId, "settings.saved", { changes }, { version });
  return { version, changes };
}

export async function savePartners(db: Db, actorId: string, list: unknown): Promise<{ version: number; changes: Change[] }> {
  const parsed = PartnersSchema.safeParse(list);
  if (!parsed.success) throw new Error(firstIssue(parsed.error));
  const before = await currentPartners(db);
  const after = [...parsed.data].sort((a, b) => a.legal_name.localeCompare(b.legal_name));
  const changes = diffJson(before, after);
  if (!changes.length) throw new Error("Nothing changed.");
  const keep = new Set(after.map((p) => p.gstin));
  for (const p of before) if (!keep.has(p.gstin)) await db.from("strategic_partners").delete().eq("gstin", p.gstin);
  if (after.length) {
    const { error } = await db.from("strategic_partners").upsert(after.map((p) => ({ ...p, added_by: actorId })), { onConflict: "gstin" });
    if (error) throw new Error(`Could not save partners: ${error.message}`);
  }
  const version = await snapshot(db, "strategic_partners", before, after, actorId);
  await audit(db, actorId, "partners.saved", { changes }, { version });
  return { version, changes };
}
