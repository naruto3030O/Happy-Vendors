import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { loadActiveRules } from "@/lib/config/active";
import { createAdminClient } from "@/lib/supabase/admin";
import { getFixView } from "@/lib/vendor/fix";
import { FixForm } from "./fix-form";

export const metadata: Metadata = { title: "What to fix · Happy Vendors" };
export const maxDuration = 60;

export default async function FixPage({ searchParams }: PageProps<"/vendor/fix">) {
  const me = await requireRole(["vendor"], "/vendor/fix");
  const sp = await searchParams;
  const db = createAdminClient();
  const view = await getFixView(db, me.id);
  if (!view) redirect("/vendor");
  const { rules } = await loadActiveRules(db);
  return (
    <FixForm
      view={view}
      ownerId={me.id}
      open={typeof sp.open === "string" ? sp.open : null}
      rules={{ required_fields: rules.required_fields, required_documents: rules.required_documents, free_mail_domains: rules.free_mail_domains, large_vendor_spend_inr: rules.large_vendor_spend_inr }}
      thresholds={rules.quality}
    />
  );
}
