import "server-only";
import type { Db } from "@/lib/pipeline/types";
import type { VersionEntry } from "@/components/admin/versioned-save";

/** Version rows → entries with the author's name (for VersionHistory). */
export async function withAuthors(db: Db, rows: { version: number; created_at: string; created_by: string | null; is_active?: boolean; data: unknown }[]): Promise<VersionEntry[]> {
  const ids = [...new Set(rows.map((r) => r.created_by).filter(Boolean))] as string[];
  const { data } = ids.length ? await db.from("profiles").select("id, full_name, email").in("id", ids) : { data: [] };
  const name = (id: string | null) => (id ? (data ?? []).find((p) => p.id === id)?.full_name ?? "—" : "seed / system");
  return rows.map((r) => ({ version: r.version, createdAt: r.created_at, by: name(r.created_by), active: r.is_active, data: r.data }));
}
