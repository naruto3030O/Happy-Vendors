import { requireRole } from "@/lib/auth/session";
import { DevOnly } from "@/components/hv/dev-mode";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { withAuthors } from "@/lib/config/history";
import { ruleVersions } from "@/lib/config/versions";
import { mergeRules } from "@/lib/pipeline/orchestrator";
import { createClient } from "@/lib/supabase/server";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreRulesAction } from "../actions";
import { RulesEditor } from "./rules-editor";
import { PageTitle } from "@/components/hv/ui";
import { VersionHistorySection } from "@/components/admin/version-history-section";

/** Rules editor (Section 11). The active version's data, overlaid on the code defaults like the pipeline does. */
export default async function RulesPage() {
  await requireRole(["admin"], "/admin/rules");
  const supabase = await createClient();
  const versions = await ruleVersions(supabase);
  const active = versions.find((v) => v.is_active);
  const current = mergeRules(DEFAULT_RULES as unknown as Record<string, unknown>, active?.data);
  return (
    <div className="grid gap-8">
      <div className="grid gap-3">
        <PageTitle green="rules">Verification</PageTitle>
        <p className="text-lg text-ink/90">The rules every application is checked against. Every save is a new version, and changes affect new runs only.<DevOnly> Active: v{active?.version ?? "—"}.</DevOnly></p>
      </div>
      <RulesEditor current={current} nextVersion={(versions[0]?.version ?? 0) + 1} />
      <VersionHistorySection>
        <VersionHistory versions={await withAuthors(supabase, versions)} restore={restoreRulesAction} />
      </VersionHistorySection>
    </div>
  );
}
