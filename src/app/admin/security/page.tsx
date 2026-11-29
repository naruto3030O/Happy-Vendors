import { requireRole } from "@/lib/auth/session";
import { withAuthors } from "@/lib/config/history";
import { currentSettings, snapshots } from "@/lib/config/versions";
import { createClient } from "@/lib/supabase/server";
import { Panel } from "@/components/dashboard/widgets";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreSnapshotAction } from "../actions";
import { SettingsEditor } from "../settings-editor";
import { PageTitle } from "@/components/hv/ui";

export default async function SettingsPage() {
  await requireRole(["admin"], "/admin/security");
  const supabase = await createClient();
  const [current, versions] = await Promise.all([currentSettings(supabase), snapshots(supabase, "settings")]);
  const restore = async (v: number) => {
    "use server";
    return restoreSnapshotAction("settings", v);
  };
  return (
    <div className="grid gap-6">
      <div>
        <PageTitle green="policy">Security</PageTitle>
        <p className="text-sm text-muted-foreground">Security, autonomy, SLA and demo mode share one versioned settings record (v{versions[0]?.version ?? 1}).</p>
      </div>
      <SettingsEditor current={current} section="security" nextVersion={(versions[0]?.version ?? 1) + 1} />
      <Panel title="Version history">
        {versions.length ? <VersionHistory versions={await withAuthors(supabase, versions)} restore={restore} /> : <p className="text-sm text-muted-foreground">No saved versions yet — the first save records the current settings as v1.</p>}
      </Panel>
    </div>
  );
}
