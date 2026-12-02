import { requireRole } from "@/lib/auth/session";
import { DevOnly } from "@/components/hv/dev-mode";
import { withAuthors } from "@/lib/config/history";
import { currentSettings, snapshots } from "@/lib/config/versions";
import { createClient } from "@/lib/supabase/server";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreSnapshotAction } from "../actions";
import { SettingsEditor } from "../settings-editor";
import { PageTitle } from "@/components/hv/ui";
import { VersionHistorySection } from "@/components/admin/version-history-section";

export default async function SettingsPage() {
  await requireRole(["admin"], "/admin/autonomy");
  const supabase = await createClient();
  const [current, versions] = await Promise.all([currentSettings(supabase), snapshots(supabase, "settings")]);
  const restore = async (v: number) => {
    "use server";
    return restoreSnapshotAction("settings", v);
  };
  return (
    <div className="grid gap-8">
      <div className="grid gap-3">
        <PageTitle green="demo mode">Autonomy, SLA and</PageTitle>
        <p className="text-lg text-ink/90">Whether a person confirms every decision, the review deadline for each priority tier, and demo mode. Each save is a new version you can restore.<DevOnly> Security, autonomy, deadlines and demo mode share one settings record (v{versions[0]?.version ?? 1}).</DevOnly></p>
      </div>
      <SettingsEditor current={current} section="autonomy" nextVersion={(versions[0]?.version ?? 1) + 1} />
      <VersionHistorySection>
        {versions.length ? <VersionHistory versions={await withAuthors(supabase, versions)} restore={restore} /> : <p className="text-base text-ink/90">No saved versions yet — the first save records the current settings as version 1.</p>}
      </VersionHistorySection>
    </div>
  );
}
