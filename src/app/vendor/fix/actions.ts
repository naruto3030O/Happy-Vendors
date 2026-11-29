"use server";

import { after } from "next/server";
import { requireRole } from "@/lib/auth/session";
import { loadActiveRules } from "@/lib/config/active";
import { runPipeline } from "@/lib/pipeline/orchestrator";
import { LockedItemError } from "@/lib/submissions/resubmit";
import { createAdminClient } from "@/lib/supabase/admin";
import { DraftError } from "@/lib/vendor/draft";
import { getFixView, stageFixUpload, submitFixes, type FixSubmission } from "@/lib/vendor/fix";
import { fixtureFiles, uploadFixtureFile } from "@/lib/vendor/demo-fixtures";
import { getAppSettings } from "@/lib/config/settings-cache";
import type { DocumentSlot } from "@/lib/vendor/form";
import { UploadRejected } from "@/lib/vendor/uploads";

type Fail = { ok: false; error: string; issues?: { key: string; error: string }[] };
function failure(e: unknown, fallback: string): Fail {
  if (e instanceof DraftError) return { ok: false, error: e.message, issues: e.issues };
  if (e instanceof UploadRejected) return { ok: false, error: e.message };
  if (e instanceof LockedItemError) return { ok: false, error: "Only the items on your fix list can be changed." };
  if (e instanceof Error && /Nothing was changed/.test(e.message)) return { ok: false, error: "Change at least one item on the list before resubmitting." };
  console.error(fallback, e);
  return { ok: false, error: fallback };
}

export async function stageFixUploadAction(input: { slot: DocumentSlot; path: string }) {
  const me = await requireRole(["vendor"], "/vendor/fix");
  const db = createAdminClient();
  try {
    const { rules } = await loadActiveRules(db);
    return { ok: true as const, staged: await stageFixUpload(db, me.id, rules, input) };
  } catch (e) {
    return failure(e, "We couldn't save this document. Please try uploading it again.");
  }
}

export async function submitFixesAction(input: FixSubmission): Promise<{ ok: true } | Fail> {
  const me = await requireRole(["vendor"], "/vendor/fix");
  const db = createAdminClient();
  let runId: string;
  let existing: boolean;
  try {
    const { rules } = await loadActiveRules(db);
    ({ runId, existing } = await submitFixes(db, me.id, rules, { ...input, idempotencyKey: String(input.idempotencyKey).slice(0, 100) }));
  } catch (e) {
    return failure(e, "We couldn't resubmit just now. Please try again.");
  }
  if (!existing) {
    after(async () => {
      try {
        await runPipeline(createAdminClient(), runId);
      } catch (e) {
        console.error(`Pipeline run ${runId} failed`, e);
      }
    });
  }
  return { ok: true };
}

/**
 * Demo mode only: stage the test case's corrected documents (fixtures/<case>/resubmit) for the
 * slots on the fix list, as if the supplier had uploaded them here (E5 resubmission).
 */
export async function stageSampleFixesAction(fixtureId: string) {
  const me = await requireRole(["vendor"], "/vendor/fix");
  if (!(await getAppSettings()).demo_mode) return { ok: false as const, error: "Test cases are only available in demo mode." };
  const files = fixtureFiles(String(fixtureId), "resubmit");
  if (!files?.length) return { ok: false as const, error: "This test case has no corrected documents." };
  const db = createAdminClient();
  try {
    const { rules } = await loadActiveRules(db);
    const view = await getFixView(db, me.id);
    if (!view) return { ok: false as const, error: "There's nothing to fix right now." };
    const staged = [];
    for (const f of files.filter((x) => view.allowedSlots.includes(x.slot))) {
      const path = await uploadFixtureFile(db, me.id, view.submissionId, f);
      staged.push(await stageFixUpload(db, me.id, rules, { slot: f.slot, path }));
    }
    return { ok: true as const, staged };
  } catch (e) {
    return failure(e, "We couldn't load the test case's corrected documents.");
  }
}
