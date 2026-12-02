import { requireRole } from "@/lib/auth/session";
import { DevOnly } from "@/components/hv/dev-mode";
import { withAuthors } from "@/lib/config/history";
import { checklistVersions } from "@/lib/config/versions";
import type { ChecklistItem } from "@/lib/review/case";
import { createClient } from "@/lib/supabase/server";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreChecklistAction } from "../actions";
import { ChecklistEditor } from "./checklist-editor";
import { PageTitle } from "@/components/hv/ui";
import { VersionHistorySection } from "@/components/admin/version-history-section";

export default async function ChecklistPage() {
  await requireRole(["admin"], "/admin/checklist");
  const supabase = await createClient();
  const versions = await checklistVersions(supabase);
  const active = versions.find((v) => v.is_active);
  return (
    <div className="grid gap-8">
      <div className="grid gap-3">
        <PageTitle green="checklist">Reviewer</PageTitle>
        <p className="text-lg text-ink/90">What a reviewer must confirm before approving. Approve stays disabled until every required item that applies is ticked, and each tick is logged.<DevOnly> Active: v{active?.version ?? "—"}.</DevOnly></p>
      </div>
      <ChecklistEditor current={(active?.items ?? []) as ChecklistItem[]} nextVersion={(versions[0]?.version ?? 0) + 1} />
      <VersionHistorySection>
        <VersionHistory versions={await withAuthors(supabase, versions.map((v) => ({ ...v, data: v.items })))} restore={restoreChecklistAction} />
      </VersionHistorySection>
    </div>
  );
}
