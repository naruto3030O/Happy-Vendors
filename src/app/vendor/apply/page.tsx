import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { loadActiveRules } from "@/lib/config/active";
import { getAppSettings } from "@/lib/config/settings-cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { applicationState, ensureDraft } from "@/lib/vendor/draft";
import { isDemoVendor } from "@/lib/vendor/demo";
import { FIXTURES } from "../../../../fixtures/definitions";
import { ApplicationWizard } from "./wizard";

export const metadata: Metadata = { title: "Application · Happy Vendors" };
// The pipeline runs after the submit response (next/server `after`); give it room on serverless.
export const maxDuration = 60;

/**
 * The application wizard. One application per supplier account: a draft opens here (on any device),
 * a pending application goes to "What to fix", anything else to the status page.
 */
export default async function ApplyPage({ searchParams }: PageProps<"/vendor/apply">) {
  const me = await requireRole(["vendor"], "/vendor/apply");
  const db = createAdminClient();
  const state = await applicationState(db, me.id);
  // "New application" (Dev Mode, demo supplier): a fresh draft next to any submitted application.
  const startNew = (await searchParams).new === "1" && (state.kind === "locked" || state.kind === "pending") && (await isDemoVendor(me.email));
  if (state.kind === "pending" && !startNew) redirect("/vendor/fix");
  if (state.kind === "locked" && !startNew) redirect("/vendor");
  const draft = state.kind === "draft" ? state.draft : await ensureDraft(db, me.id, { allowNew: startNew });
  const [{ rules }, settings] = await Promise.all([loadActiveRules(db), getAppSettings()]);

  return (
    <ApplicationWizard
      draft={draft}
      ownerId={me.id}
      rules={{ required_fields: rules.required_fields, required_documents: rules.required_documents, free_mail_domains: rules.free_mail_domains, large_vendor_spend_inr: rules.large_vendor_spend_inr }}
      thresholds={rules.quality}
      demoMode={settings.demo_mode}
      samples={settings.demo_mode ? FIXTURES.map((f) => ({ id: f.id, title: `${f.edgeCase ? `${f.edgeCase}: ` : ""}${f.title}` })) : []}
    />
  );
}
