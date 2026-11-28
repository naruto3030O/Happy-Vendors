import { NextResponse, type NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { queryAudit, toCsv } from "@/lib/audit/query";

/** CSV export of the audit log with the viewer's filters (admins only; RLS enforces it too). The export itself is audited. */
export async function GET(req: NextRequest) {
  const me = await getCurrentProfile();
  if (me?.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const supabase = await createClient();
  const f = { action: sp.get("action") ?? undefined, entity: sp.get("entity") ?? undefined, actor: sp.get("actor") ?? undefined, from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined };
  const rows = await queryAudit(supabase, f, 10000);
  await supabase.from("audit_log").insert({ actor_id: me.id, actor_role: "admin", action: "audit.exported", entity: "audit_log", entity_id: null, after: { filters: f, rows: rows.length } });
  const csv = toCsv(rows as Record<string, unknown>[], ["at", "actor_id", "actor_role", "action", "entity", "entity_id", "before", "after"]);
  return new NextResponse(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
}
