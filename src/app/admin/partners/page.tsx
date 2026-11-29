import { requireRole } from "@/lib/auth/session";
import { withAuthors } from "@/lib/config/history";
import { currentPartners, snapshots } from "@/lib/config/versions";
import { createClient } from "@/lib/supabase/server";
import { Panel } from "@/components/dashboard/widgets";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreSnapshotAction } from "../actions";
import { PartnersEditor } from "./partners-editor";
import { PageTitle } from "@/components/hv/ui";

export default async function PartnersPage() {
  await requireRole(["admin"], "/admin/partners");
  const supabase = await createClient();
  const [current, versions] = await Promise.all([currentPartners(supabase), snapshots(supabase, "strategic_partners")]);
  const restore = async (v: number) => {
    "use server";
    return restoreSnapshotAction("strategic_partners", v);
  };
  return (
    <div className="grid gap-6">
      <div>
        <PageTitle green="partners">Strategic</PageTitle>
        <p className="text-sm text-muted-foreground">
          Vendors matching a partner&apos;s GSTIN and email domain get up to 40 priority points and a Tier 1 deadline. Same checks for everyone.
        </p>
      </div>
      <PartnersEditor current={current} nextVersion={(versions[0]?.version ?? 1) + 1} />
      <Panel title="Version history">
        {versions.length ? (
          <VersionHistory versions={await withAuthors(supabase, versions)} restore={restore} />
        ) : (
          <p className="text-sm text-muted-foreground">No saved versions yet — the first save records the current list as v1.</p>
        )}
      </Panel>
    </div>
  );
}
