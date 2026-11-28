"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { isDemoVendor } from "@/lib/vendor/demo";
import { BUCKET } from "@/lib/pipeline/stages/util";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Demo mode only, seeded demo vendor only: clear this account's application(s) and files so the next
 * test case can be submitted from the browser (one application per account otherwise).
 * Audited; the audit log itself is append-only.
 */
export async function startNewDemoApplication() {
  const me = await requireRole(["vendor"], "/vendor");
  if (!(await isDemoVendor(me.email))) redirect("/vendor");
  const db = createAdminClient();
  const { data: mine } = await db.from("vendors").select("id").eq("owner_profile_id", me.id);
  if (mine?.length) await db.from("vendors").delete().eq("owner_profile_id", me.id); // cascades
  const { data: folders } = await db.storage.from(BUCKET).list(me.id, { limit: 1000 });
  for (const f of folders ?? []) {
    const { data: files } = await db.storage.from(BUCKET).list(`${me.id}/${f.name}`, { limit: 1000 });
    if (files?.length) await db.storage.from(BUCKET).remove(files.map((x) => `${me.id}/${f.name}/${x.name}`));
  }
  await db.from("audit_log").insert({ actor_id: me.id, actor_role: "vendor", action: "demo.new_application", entity: "vendor", entity_id: null, after: { removed: mine?.map((v) => v.id) ?? [] } });
  redirect("/vendor/apply");
}
