import { requireRole } from "@/lib/auth/session";
import { DEFAULT_RULES } from "@/lib/config/defaults";
import { withAuthors } from "@/lib/config/history";
import { ruleVersions } from "@/lib/config/versions";
import { mergeRules } from "@/lib/pipeline/orchestrator";
import { createClient } from "@/lib/supabase/server";
import { Panel } from "@/components/dashboard/widgets";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreRulesAction } from "../actions";
import { RulesEditor } from "./rules-editor";
import { PageTitle } from "@/components/hv/ui";

/** Rules editor (Section 11). The active version's data, overlaid on the code defaults like the pipeline does. */
export default async function RulesPage() {
  await requireRole(["admin"], "/admin/rules");
  const supabase = await createClient();
  const versions = await ruleVersions(supabase);
  const active = versions.find((v) => v.is_active);
  const current = mergeRules(DEFAULT_RULES as unknown as Record<string, unknown>, active?.data);
  return (
    <div className="grid gap-6">
      <div>
        <PageTitle green="rules">Verification</PageTitle>
        <p className="text-sm text-muted-foreground">Active: v{active?.version ?? "—"}. Every save is a new version; each run records the version it used. Changes affect new runs only.</p>
      </div>
      <RulesEditor current={current} nextVersion={(versions[0]?.version ?? 0) + 1} />
      <Panel title="Version history">
        <VersionHistory versions={await withAuthors(supabase, versions)} restore={restoreRulesAction} />
      </Panel>
    </div>
  );
}
