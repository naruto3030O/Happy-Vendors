"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient as createPlainClient } from "@supabase/supabase-js";
import { requireRole } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { currentSettings } from "@/lib/config/versions";
import { runPipeline } from "@/lib/pipeline/orchestrator";
import { assignCase, openCases } from "@/lib/review/assign";
import { ageCaseForDemo, CaseError, decideCase, rerunCase, revealAccountNumber, tickChecklistItems, type DecideInput, type Ticks } from "@/lib/review/case";
import { slaSweep, type SweepReport } from "@/lib/review/sla";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient as createServerClient } from "@/lib/supabase/server";
import { BUCKET } from "@/lib/pipeline/stages/util";

type Fail = { ok: false; error: string; field?: string };
function failure(e: unknown, fallback: string): Fail {
  if (e instanceof CaseError) return { ok: false, error: e.message, field: e.field };
  if (e instanceof Error && e.message) return { ok: false, error: e.message };
  console.error(fallback, e);
  return { ok: false, error: fallback };
}

/**
 * Step-up (Section 13): verify the password with a throwaway session that is revoked right away.
 * The browser session is untouched (scope "local" signs out only this extra session).
 */
async function verifyPassword(email: string, password: string): Promise<boolean> {
  const c = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) return false;
  await c.auth.signOut({ scope: "local" });
  return true;
}

export async function tickAction(runId: string, items: { key: string; checked: boolean; seq?: number }[]): Promise<{ ok: true; ticks: Ticks } | Fail> {
  const me = await requireRole(["reviewer", "admin"], `/reviewer/cases/${runId}`);
  try {
    const clean = (Array.isArray(items) ? items : []).slice(0, 100).map((i) => ({ key: String(i.key), checked: !!i.checked, seq: typeof i.seq === "number" && Number.isFinite(i.seq) ? i.seq : undefined }));
    return { ok: true, ticks: await tickChecklistItems(createAdminClient(), { runId, actorId: me.id, items: clean }) };
  } catch (e) {
    return failure(e, "Couldn't save the tick. Please try again.");
  }
}

export async function decideAction(input: Omit<DecideInput, "actor">): Promise<{ ok: true; overrodeAi: boolean } | Fail> {
  const me = await requireRole(["reviewer", "admin"], `/reviewer/cases/${input.runId}`);
  const db = createAdminClient();
  try {
    const { session_policy } = await currentSettings(db);
    const res = await decideCase(db, { ...input, actor: { id: me.id, role: me.role as "reviewer" | "admin", email: me.email } }, { stepUp: session_policy.step_up_before_decision, verifyPassword });
    revalidatePath("/reviewer");
    return { ok: true, overrodeAi: res.overrodeAi };
  } catch (e) {
    return failure(e, "Couldn't record the decision. Please try again.");
  }
}

export async function rerunAction(runId: string, freshAi: boolean): Promise<{ ok: true; runId: string } | Fail> {
  const me = await requireRole(["reviewer", "admin"], `/reviewer/cases/${runId}`);
  const db = createAdminClient();
  try {
    const { runId: next } = await rerunCase(db, { runId, actorId: me.id, freshAi });
    after(async () => {
      try {
        await runPipeline(createAdminClient(), next);
      } catch (e) {
        console.error(`Re-run ${next} failed`, e);
      }
    });
    return { ok: true, runId: next };
  } catch (e) {
    return failure(e, "Couldn't start the re-run.");
  }
}

export async function reassignAction(runId: string, reviewerId: string): Promise<{ ok: true } | Fail> {
  const me = await requireRole(["admin"], `/reviewer/cases/${runId}`);
  const db = createAdminClient();
  try {
    const c = (await openCases(db)).find((x) => x.runId === runId);
    if (!c) throw new CaseError("This case is no longer open.");
    if (c.ownerProfileId === reviewerId || c.invitedBy === reviewerId) throw new CaseError("That person submitted or invited this vendor, so they can't review it.");
    await assignCase(db, { runId, reviewerId, actorId: me.id, reason: `reassigned by ${me.fullName ?? "an admin"}`, legalName: c.legalName, dueAt: c.dueAt });
    revalidatePath(`/reviewer/cases/${runId}`);
    return { ok: true };
  } catch (e) {
    return failure(e, "Couldn't reassign.");
  }
}

export async function revealAccountAction(vendorId: string): Promise<{ ok: true; number: string } | Fail> {
  const me = await requireRole(["admin"], "/reviewer");
  try {
    return { ok: true, number: await revealAccountNumber(createAdminClient(), { vendorId, actor: { id: me.id, role: me.role } }) };
  } catch (e) {
    return failure(e, "Couldn't show the account number.");
  }
}

/** Demo mode (E15 without waiting): put the case at 55 % / 85 % / 105 % of its SLA, then run the sweep. */
export async function demoAgeAction(runId: string, fraction: number): Promise<{ ok: true; report: SweepReport } | Fail> {
  const me = await requireRole(["reviewer", "admin"], `/reviewer/cases/${runId}`);
  if (!(await getAppSettings()).demo_mode) return { ok: false, error: "Only available in demo mode." };
  const db = createAdminClient();
  try {
    await ageCaseForDemo(db, { runId, fraction: Math.min(1.5, Math.max(0, fraction)), actorId: me.id });
    const report = await slaSweep(db, new Date(), { digest: false });
    revalidatePath(`/reviewer/cases/${runId}`);
    return { ok: true, report };
  } catch (e) {
    return failure(e, "Couldn't age the case.");
  }
}

/**
 * 5-minute links for every document of a case, signed in one batch. Called by the case view after
 * it appears, so the page never waits on Storage. Staff only (RLS lets staff read the documents).
 */
export async function documentUrlsAction(runId: string): Promise<{ ok: true; urls: Record<string, string> } | Fail> {
  await requireRole(["reviewer", "admin"], "/reviewer");
  try {
    const supabase = await createServerClient();
    const { data: run } = await supabase.from("runs").select("submission_id").eq("id", String(runId)).maybeSingle();
    if (!run) return { ok: false, error: "Case not found." };
    const { data: docs } = await supabase.from("documents").select("id, storage_path").eq("submission_id", run.submission_id);
    if (!docs?.length) return { ok: true, urls: {} };
    const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUrls(docs.map((d) => d.storage_path), 300);
    if (error || !data) return { ok: false, error: "Couldn't open the documents just now." };
    const byPath = new Map(data.map((x) => [x.path, x.signedUrl]));
    return { ok: true, urls: Object.fromEntries(docs.map((d) => [d.id, byPath.get(d.storage_path) ?? ""]).filter(([, u]) => u)) };
  } catch (e) {
    return failure(e, "Couldn't open the documents just now.");
  }
}
