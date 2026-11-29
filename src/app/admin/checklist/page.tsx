import { requireRole } from "@/lib/auth/session";
import { withAuthors } from "@/lib/config/history";
import { checklistVersions } from "@/lib/config/versions";
import type { ChecklistItem } from "@/lib/review/case";
import { createClient } from "@/lib/supabase/server";
import { Panel } from "@/components/dashboard/widgets";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreChecklistAction } from "../actions";
import { ChecklistEditor } from "./checklist-editor";
import { PageTitle } from "@/components/hv/ui";

export default async function ChecklistPage() {
  await requireRole(["admin"], "/admin/checklist");
  const supabase = await createClient();
  const versions = await checklistVersions(supabase);
  const active = versions.find((v) => v.is_active);
  return (
    <div className="grid gap-6">
      <div>
        <PageTitle green="checklist">Reviewer</PageTitle>
        <p className="text-sm text-muted-foreground">Active: v{active?.version ?? "—"}. Reviewers can&apos;t approve until every required item that applies is ticked; each tick is logged.</p>
      </div>
      <ChecklistEditor current={(active?.items ?? []) as ChecklistItem[]} nextVersion={(versions[0]?.version ?? 0) + 1} />
      <Panel title="Version history">
        <VersionHistory versions={await withAuthors(supabase, versions.map((v) => ({ ...v, data: v.items })))} restore={restoreChecklistAction} />
      </Panel>
    </div>
  );
}
