import type { Db } from "@/lib/pipeline/types";

export type AuditFilters = { action?: string; entity?: string; actor?: string; from?: string; to?: string };

/** Audit log query shared by the viewer and the CSV export (dates are IST calendar days). */
export async function queryAudit(db: Db, f: AuditFilters, limit = 500) {
  let q = db.from("audit_log").select("id, at, actor_id, actor_role, action, entity, entity_id, before, after").order("at", { ascending: false }).limit(limit);
  const clean = (s?: string) => s?.trim().replace(/[%,()*\\]/g, "").slice(0, 60);
  if (clean(f.action)) q = q.ilike("action", `${clean(f.action)}%`);
  if (clean(f.entity)) q = q.eq("entity", clean(f.entity)!);
  if (f.actor && /^[0-9a-f-]{36}$/.test(f.actor)) q = q.eq("actor_id", f.actor);
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) q = q.gte("at", new Date(`${f.from}T00:00:00+05:30`).toISOString());
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) q = q.lt("at", new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + 86_400_000).toISOString());
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  // Quote everything and neutralise spreadsheet formulas (CSV injection).
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export function toCsv(rows: Record<string, unknown>[], cols: string[]): string {
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
}
