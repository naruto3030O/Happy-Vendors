import { requireRole } from "@/lib/auth/session";
import { withAuthors } from "@/lib/config/history";
import { currentPartners, snapshots } from "@/lib/config/versions";
import { createClient } from "@/lib/supabase/server";
import { VersionHistory } from "@/components/admin/versioned-save";
import { restoreSnapshotAction } from "../actions";
import { PartnersEditor } from "./partners-editor";
import { PageTitle } from "@/components/hv/ui";
import { VersionHistorySection } from "@/components/admin/version-history-section";

export default async function PartnersPage() {
  await requireRole(["admin"], "/admin/partners");
  const supabase = await createClient();
  const [current, versions] = await Promise.all([currentPartners(supabase), snapshots(supabase, "strategic_partners")]);
  const restore = async (v: number) => {
    "use server";
    return restoreSnapshotAction("strategic_partners", v);
  };
  return (
    <div className="grid gap-8">
      <div className="grid gap-3">
        <PageTitle green="partners">Strategic</PageTitle>
        <p className="text-lg text-ink/90">
          Vendors matching a partner&apos;s GSTIN and email domain get up to 40 priority points and a Tier 1 deadline. Same checks for everyone.
        </p>
      </div>
      <PartnersEditor current={current} nextVersion={(versions[0]?.version ?? 1) + 1} />
      <VersionHistorySection>
        {versions.length ? (
          <VersionHistory versions={await withAuthors(supabase, versions)} restore={restore} />
        ) : (
          <p className="text-base text-ink/90">No saved versions yet — the first save records the current list as version 1.</p>
        )}
      </VersionHistorySection>
    </div>
  );
}
