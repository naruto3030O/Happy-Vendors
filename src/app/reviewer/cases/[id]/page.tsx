import { applicationNo } from "@/lib/vendor/status";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { currentSettings } from "@/lib/config/versions";
import { activeChecklist, applicableItems, loadTicks } from "@/lib/review/case";
import { createClient } from "@/lib/supabase/server";
import { SlaCountdown } from "@/components/review/sla-countdown";
import { StatusText } from "@/components/hv/status-badge";
import { DevOnly } from "@/components/hv/dev-mode";
import { TextLink } from "@/components/hv/ui";
import { formatGstinForDisplay } from "@/lib/validators";
import { CaseWorkspace, type CaseData } from "./case-workspace";

export const metadata: Metadata = { title: "Case · Happy Vendors" };
export const maxDuration = 60;

/**
 * Case view (Section 14): documents on one side with what the AI read from each (value, confidence,
 * page, source snippet), fields + findings + checklist + decision on the other.
 * Reads through the reviewer's own session (RLS: staff); documents via 5-minute signed URLs.
 */
export default async function CasePage({ params }: PageProps<"/reviewer/cases/[id]">) {
  const me = await requireRole(["reviewer", "admin"], "/reviewer");
  const { id } = await params;
  const supabase = await createClient();
  // Round trip 1: the run with its submission and vendor (one joined query instead of three).
  const VENDOR_COLS = "id, legal_name, trade_name, entity_type, gstin, pan, cin_or_llpin, address_line, city, state, pincode, contact_name, contact_email, contact_phone, status, owner_profile_id, priority_score, priority_reasons, is_strategic, invite_id, udyam_number, msme_class_claimed, msme_class, msme_activity, msme_verified, payment_terms_days";
  const { data: run } = await supabase
    .from("runs")
    .select(`id, submission_id, status, decision, trigger, created_at, entered_review_at, due_at, sla_tier, assigned_to, config_version, submissions!inner(id, vendor_id, version, form_data, submitted_at, vendors!inner(${VENDOR_COLS}))`)
    .eq("id", id)
    .maybeSingle();
  if (!run) notFound();
  const sub = run.submissions as unknown as { id: string; vendor_id: string; version: number; form_data: Record<string, unknown> | null; submitted_at: string | null; vendors: Record<string, unknown> & { id: string; legal_name: string | null; gstin: string | null; status: string; owner_profile_id: string; priority_score: number; priority_reasons: unknown; invite_id: string | null; entity_type: string | null; udyam_number: string | null; msme_class_claimed: string | null; msme_verified: boolean; msme_class: string | null; msme_activity: string | null; payment_terms_days: number | null } };
  const vendor = sub.vendors;
  const vendorId = vendor.id;

  // Round trip 2: everything else at once. Document links are signed later, in the browser, so
  // the page doesn't wait for Storage.
  const [{ data: bank }, { data: docs }, { data: stages }, { data: findings }, { data: flags }, { data: reviews }, { data: people }, { data: latestSub }, { data: invite }, checklist, ticks, settings, live] = await Promise.all([
    supabase.from("bank_accounts").select("holder_name, ifsc, account_last4").eq("vendor_id", vendorId).maybeSingle(),
    supabase.from("documents").select("id, slot, mime_type, page_count, detected_type, extracted, extraction_confidence, blur_score, legible").eq("submission_id", run.submission_id).order("created_at"),
    supabase.from("run_stages").select("key, label, status, summary, output").eq("run_id", id).order("order"),
    supabase.from("findings").select("id, stage_key, check_code, severity, field, expected, actual, evidence, internal_message, vendor_message").eq("run_id", id).order("created_at"),
    supabase.from("risk_flags").select("id, code, note, run_id").eq("vendor_id", vendorId).eq("resolved", false),
    supabase.from("reviews").select("reviewer_id, decision, reason, overrode_ai, created_at").eq("run_id", id).order("created_at"),
    supabase.from("profiles").select("id, full_name, role, is_out_of_office").in("role", ["requester", "reviewer", "admin"]),
    supabase.from("submissions").select("id").eq("vendor_id", vendorId).order("version", { ascending: false }).limit(1).single(),
    vendor.invite_id
      ? supabase.from("vendor_invites").select("requested_by, needed_by, category, reason, urgent_justification, expected_annual_spend_inr, spend_status, created_at").eq("id", vendor.invite_id).maybeSingle()
      : Promise.resolve({ data: null }),
    activeChecklist(supabase),
    loadTicks(supabase, id),
    currentSettings(supabase),
    getAppSettings(),
  ]);
  const staff = (people ?? []).filter((p) => p.role !== "requester");
  const name = (pid: string | null) => (people ?? []).find((s) => s.id === pid)?.full_name ?? (pid ? "—" : "Unassigned");
  // "Open case" (Assumption 42) without scanning every case: the vendor is waiting for a person,
  // and this run is its latest and has entered review.
  const isLatest = latestSub?.id === run.submission_id;
  const isOpen = vendor.status === "needs_review" && isLatest && run.status === "completed" && !!run.entered_review_at;
  const stageOut = (k: string) => (stages ?? []).find((s) => s.key === k)?.output as Record<string, unknown> | undefined;
  const decision = stageOut("decision") as { recommendation?: string; reasons?: string[]; counts?: Record<string, number> } | undefined;

  const data: CaseData = {
    runId: id,
    me: { id: me.id, role: me.role as "reviewer" | "admin", name: me.fullName ?? me.email ?? "Reviewer" },
    isOpen,
    isLatest,
    ownsVendor: vendor.owner_profile_id === me.id || (!!invite && invite.requested_by === me.id),
    vendor: { id: vendor.id, status: vendor.status, entityType: vendor.entity_type, legalName: vendor.legal_name ?? "—" },
    form: (sub.form_data ?? {}) as Record<string, unknown>,
    bank: bank ?? null,
    recommendation: decision?.recommendation ?? null,
    reasons: decision?.reasons ?? [],
    documents: (docs ?? []).map((d) => ({
      id: d.id,
      slot: d.slot,
      mime: d.mime_type,
      url: null,
      pages: d.page_count,
      detectedType: d.detected_type,
      confidence: d.extraction_confidence,
      fields: ((d.extracted as { fields?: Record<string, { value: string | null; confidence: number; page: number | null; snippet: string | null }> } | null)?.fields) ?? {},
      suspicious: ((d.extracted as { suspicious_text?: string[] } | null)?.suspicious_text) ?? [],
      blurScore: d.blur_score,
    })),
    findings: (findings ?? []) as CaseData["findings"],
    bankMatch: (stageOut("bank_match") as CaseData["bankMatch"]) ?? null,
    registry: (stageOut("registry") as Record<string, unknown>) ?? null,
    checklist: applicableItems(checklist.items, vendor.entity_type),
    checklistVersion: checklist.version,
    ticks,
    flags: flags ?? [],
    reviews: (reviews ?? []).map((r) => ({ ...r, reviewer: name(r.reviewer_id) })),
    staff: (staff ?? []).filter((s) => s.id !== vendor.owner_profile_id).map((s) => ({ id: s.id, name: `${s.full_name ?? "—"}${s.is_out_of_office ? " (away)" : ""}`, role: s.role })),
    assignedTo: run.assigned_to,
    stepUp: settings.session_policy.step_up_before_decision,
    demoMode: live.demo_mode,
    runStatus: run.status,
    invite: invite
      ? { requester: name(invite.requested_by), requestedById: invite.requested_by, neededBy: String(invite.needed_by), category: invite.category, reason: invite.reason, urgent: invite.urgent_justification, spend: Number(invite.expected_annual_spend_inr), spendStatus: invite.spend_status }
      : null,
    msme: vendor.udyam_number || vendor.msme_class_claimed || vendor.msme_verified
      ? { number: vendor.udyam_number, claimed: vendor.msme_class_claimed, verified: vendor.msme_verified, class: vendor.msme_class, activity: vendor.msme_activity, paymentTermsDays: vendor.payment_terms_days }
      : null,
    priority: { score: vendor.priority_score, reasons: (vendor.priority_reasons ?? []) as { signal: string; points: number; detail: string }[] },
  };

  return (
    <div className="grid gap-8">
      <div className="grid gap-4">
        <Link href="/reviewer" className="text-base text-soft hover:text-ink">← Review queue</Link>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <div className="grid gap-2">
            <h1 className="text-3xl leading-tight font-semibold tracking-tight text-ink md:text-5xl">{vendor.legal_name}</h1>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-base text-soft md:text-lg">
              <span>Application <span className="font-medium text-ink">{applicationNo(vendor.id)}</span></span>
              <span className="tracking-wider text-ink">{vendor.gstin ? formatGstinForDisplay(vendor.gstin) : "—"}</span>
              <StatusText staff status={vendor.status} />
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-6 text-base md:text-lg">
            <TextLink href={`/reviewer/runs/${id}`}>Live run view</TextLink>
            <TextLink href={`/reviewer/runs/${id}?replay=1`}>Replay</TextLink>
          </div>
        </div>
      </div>
      <CaseWorkspace
        data={data}
        meta={
          <p className="-mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-base text-soft">
            <span className="inline-flex items-center gap-2">Deadline <SlaCountdown enteredAt={run.entered_review_at} dueAt={run.due_at} /></span>
            <span aria-hidden>·</span>
            <span>Owner {name(run.assigned_to)}</span>
            <span aria-hidden>·</span>
            <span>Priority {vendor.priority_score} ({run.sla_tier === "tier1" ? "Tier 1" : run.sla_tier === "high" ? "high" : "standard"})</span>
            <span aria-hidden>·</span>
            <span>Version {sub.version}</span>
            <DevOnly><span>· Rules v{run.config_version ?? "?"}</span></DevOnly>
          </p>
        }
      />
    </div>
  );
}
