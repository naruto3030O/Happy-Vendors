import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { RunRow, StageRow } from "@/components/review/live-run-view";

type VendorRunRecord = Pick<RunRow, "id" | "status" | "decision" | "trigger" | "started_at" | "finished_at" | "duration_ms"> & {
  submissions: {
    version: number;
    submitted_name: string | null;
    vendors: { id: string; legal_name: string | null };
  };
};

const RUN_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Check ownership with the caller's session before reading stage progress through the service role. */
export async function loadVendorRun(id: string, ownerId: string) {
  if (!RUN_ID.test(id)) return null;
  const db = await createClient();
  const { data, error } = await db.from("runs")
    .select("id, status, decision, trigger, started_at, finished_at, duration_ms, submissions!inner(version, submitted_name:form_data->>legal_name, vendors!inner(id, legal_name))")
    .eq("id", id)
    .eq("submissions.vendors.owner_profile_id", ownerId)
    .maybeSingle()
    .overrideTypes<VendorRunRecord, { merge: false }>();
  if (error) throw new Error("Could not load application run");
  if (!data) return null;

  const { data: stageRows, error: stageError } = await createAdminClient().from("run_stages")
    .select("order, key, label, status, started_at, finished_at")
    .eq("run_id", id)
    .order("order");
  if (stageError) throw new Error("Could not load application progress");

  const { submissions, ...record } = data;
  const run: RunRow = {
    ...record,
    decision: record.decision === "approved" || record.decision === "pending" ? record.decision : null,
    config_version: null,
    due_at: null,
    sla_tier: null,
  };
  // Outcomes and summaries for individual checks can reveal internal risk signals.
  const stages: StageRow[] = (stageRows ?? []).map((stage) => ({
    order: stage.order,
    key: stage.key,
    label: stage.key === "risk" ? "Additional verification" : stage.label,
    status: stage.status === "waiting" || stage.status === "running" ? stage.status : "completed",
    started_at: stage.started_at,
    finished_at: stage.finished_at,
    summary: null,
    output: null,
  }));
  return { run, stages, application: submissions };
}
