import { NextResponse, type NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { tickChecklistItems } from "@/lib/review/case";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Checklist saves sent while the page is being hidden or closed (fetch keepalive from the case view).
 * Same rules as the server action: staff only, open case, independence, latest action wins per item
 * (so a save that also arrives by the normal route is harmless).
 */
export async function POST(req: NextRequest) {
  const me = await getCurrentProfile();
  if (!me || (me.role !== "reviewer" && me.role !== "admin")) return NextResponse.json({ ok: false }, { status: 401 });
  let body: { runId?: unknown; items?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const runId = typeof body.runId === "string" ? body.runId : "";
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 100).map((i: { key?: unknown; checked?: unknown; seq?: unknown }) => ({
    key: String(i.key ?? ""),
    checked: !!i.checked,
    seq: typeof i.seq === "number" && Number.isFinite(i.seq) ? i.seq : undefined,
  }));
  if (!runId || !items.length) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    await tickChecklistItems(createAdminClient(), { runId, actorId: me.id, items });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "failed" }, { status: 409 });
  }
}
