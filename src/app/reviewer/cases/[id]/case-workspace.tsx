"use client";

import { TickQueue, type SaveState } from "@/lib/review/tick-queue";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, ExternalLink, Eye, Flag, Info, Minus, Plus, Scale, TriangleAlert, UserRound, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { DevOnly, useDevMode } from "@/components/hv/dev-mode";
import { btn, H2 } from "@/components/hv/ui";
import { Insight } from "@/components/hv/text";
import { cinDisplay, group4, maskedAccount } from "@/lib/format";
import { checkLabel, fieldLabel, plainFinding, plainText, SEVERITY_LABEL, slotLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { formatGstinForDisplay } from "@/lib/validators";
import { FIELD_LABELS, SLOT_INFO, type DocumentSlot, type FieldKey } from "@/lib/vendor/form";
import type { ChecklistItem, Ticks } from "@/lib/review/case";
import { decideAction, demoAgeAction, documentUrlsAction, reassignAction, rerunAction, revealAccountAction, tickAction } from "./actions";

export type CaseData = {
  runId: string;
  me: { id: string; role: "reviewer" | "admin"; name: string };
  isOpen: boolean;
  isLatest: boolean;
  ownsVendor: boolean;
  vendor: { id: string; status: string; entityType: string | null; legalName: string };
  form: Record<string, unknown>;
  bank: { holder_name: string | null; ifsc: string | null; account_last4: string | null } | null;
  recommendation: string | null;
  reasons: string[];
  documents: {
    id: string;
    slot: string;
    mime: string | null;
    url: string | null;
    pages: number | null;
    detectedType: string | null;
    confidence: number | null;
    fields: Record<string, { value: string | null; confidence: number; page: number | null; snippet: string | null }>;
    suspicious: string[];
    blurScore: number | null;
  }[];
  findings: { id: string; stage_key: string; check_code: string; severity: "info" | "fixable" | "review" | "blocker"; field: string | null; expected: string | null; actual: string | null; evidence: { slot?: string; page?: number | null; snippet?: string | null } | null; internal_message: string; vendor_message: string }[];
  bankMatch: { legalName?: { raw: string; normalized: string }; holderName?: { raw: string; normalized: string }; score?: number; band?: string } | null;
  registry: Record<string, unknown> | null;
  checklist: ChecklistItem[];
  checklistVersion: number | null;
  ticks: Ticks;
  flags: { id: string; code: string; note: string; run_id: string | null }[];
  reviews: { reviewer: string; decision: string | null; reason: string | null; overrode_ai: boolean; created_at: string }[];
  staff: { id: string; name: string; role: string }[];
  assignedTo: string | null;
  stepUp: boolean;
  demoMode: boolean;
  runStatus: string;
  invite: { requester: string; requestedById: string; neededBy: string; category: string; reason: string; urgent: string | null; spend: number; spendStatus: string } | null;
  msme: { number: string | null; claimed: string | null; verified: boolean; class: string | null; activity: string | null; paymentTermsDays: number | null } | null;
  priority: { score: number; reasons: { signal: string; points: number; detail: string }[] };
};

/** Severity: a coloured rule on the left + an icon + the word (never colour alone). */
const SEV_STYLE: Record<string, string> = { blocker: "border-l-[#C62828]", review: "border-l-ink", fixable: "border-l-[#E08A00]", info: "border-l-[#BDBDBD]" };
const SEV_ICON: Record<string, ReactNode> = {
  blocker: <CircleAlert className="size-5 text-[#C62828]" strokeWidth={1.75} />,
  review: <UserRound className="size-5 text-ink" strokeWidth={1.75} />,
  fixable: <TriangleAlert className="size-5 text-[#9A5B00]" strokeWidth={1.75} />,
  info: <Info className="size-5 text-soft" strokeWidth={1.75} />,
};
const textareaClass = "w-full rounded-xl border border-line bg-white p-3 text-base text-ink";
const REC_TEXT: Record<string, { title: string; sub: string }> = {
  approve: { title: "AI recommends approve", sub: "Every check passed. Tick the checklist and confirm." },
  reject: { title: "AI recommends reject", sub: "A blocker was found. The vendor has been told nothing yet — your confirmation is needed first." },
  review: { title: "Needs your decision", sub: "The checks found things only a person can judge." },
  request_info: { title: "AI recommends asking the vendor for fixes", sub: "Something the vendor can correct was found." },
};
const AI_TO_HUMAN: Record<string, "approved" | "rejected" | "pending"> = { approve: "approved", reject: "rejected", request_info: "pending" };
const REQUESTABLE = ["legal_name", "gstin", "pan", "cin_or_llpin", "address_line", "bank.holder_name", "bank.ifsc", "bank.account_number", "doc:gst_certificate", "doc:pan_card", "doc:cancelled_cheque", "doc:incorporation_certificate"];
const targetLabel = (t: string) => (t.startsWith("doc:") ? SLOT_INFO[t.slice(4) as DocumentSlot].label : FIELD_LABELS[t as FieldKey]);
const ist = (iso: string) => `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST`;
const norm = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** IDs shown the way the vendor flow shows them. */
const display = (field: string, v: string | null | undefined) => {
  if (!v) return v ?? "";
  if (field === "gstin") return formatGstinForDisplay(v);
  if (field === "cin_or_llpin" || field === "cin") return cinDisplay(v);
  if (field === "ifsc") return group4(v);
  return v;
};

/** Presence: who else has this case open right now ("Priya is reviewing this"). */
function useOthersViewing(runId: string, me: CaseData["me"]) {
  const [others, setOthers] = useState<string[]>([]);
  useEffect(() => {
    const supabase = createClient();
    const ch = supabase.channel(`case-${runId}`, { config: { presence: { key: me.id } } });
    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState<{ name: string }>();
      setOthers(Object.entries(state).filter(([k]) => k !== me.id).map(([, v]) => v[0]?.name ?? "Someone"));
    }).subscribe((status) => {
      if (status === "SUBSCRIBED") void ch.track({ name: me.name });
    });
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [runId, me.id, me.name]);
  return others;
}

/** A case section on white: dotted divider, 30px H2, optional actions under the heading. */
function Block({ title, children, action, className, id }: { title: string; children: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} aria-label={title} className={cn("grid min-w-0 scroll-mt-28 gap-5 border-t border-dotted border-[#9A9A9A] pt-8", className)}>
      <H2>{title}</H2>
      {action && <div className="flex flex-wrap gap-3">{action}</div>}
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Highlight({ text, value }: { text: string | null; value: string | null }) {
  if (!text) return <span className="text-soft">—</span>;
  if (!value) return <>{text}</>;
  const i = text.toLowerCase().indexOf(value.toLowerCase());
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded bg-[#D8F7C2] px-0.5 text-ink">{text.slice(i, i + value.length)}</mark>
      {text.slice(i + value.length)}
    </>
  );
}

/** The uploaded document in a light frame with our own controls (no browser PDF toolbar). */
function DocViewer({ doc }: { doc: CaseData["documents"][number] }) {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const pages = doc.pages ?? 1;
  const isPdf = doc.mime === "application/pdf";
  if (doc.url === null) return <p className="grid h-[12.5rem] place-items-center rounded-3xl border border-line bg-white text-base text-soft">Loading the document…</p>;
  if (!doc.url) return <p className="text-base text-soft">Preview unavailable.</p>;
  const src = isPdf ? `${doc.url}#toolbar=0&navpanes=0&scrollbar=0&page=${page}&zoom=${zoom}` : doc.url;
  const iconBtn = "grid size-9 place-items-center rounded-full border border-[#C9C9C9] bg-white text-ink hover:bg-fill disabled:opacity-40";
  return (
    <div className="overflow-hidden rounded-3xl border border-line bg-white">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-lilac px-4 py-2 text-sm text-ink">
        {isPdf && pages > 1 && (
          <span className="flex items-center gap-2">
            <button type="button" className={iconBtn} aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="size-4" /></button>
            <span className="tabular-nums">Page {page} of {pages}</span>
            <button type="button" className={iconBtn} aria-label="Next page" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}><ChevronRight className="size-4" /></button>
          </span>
        )}
        <span className="flex items-center gap-2">
          <button type="button" className={iconBtn} aria-label="Zoom out" disabled={zoom <= 50} onClick={() => setZoom((z) => z - 25)}><Minus className="size-4" /></button>
          <span className="w-12 text-center tabular-nums">{zoom}%</span>
          <button type="button" className={iconBtn} aria-label="Zoom in" disabled={zoom >= 200} onClick={() => setZoom((z) => z + 25)}><Plus className="size-4" /></button>
        </span>
        <a href={doc.url} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1.5 font-medium text-link underline underline-offset-4">
          Open in new tab <ExternalLink aria-hidden className="size-4" />
        </a>
      </div>
      {isPdf ? (
        <iframe key={src} src={src} title={`${slotLabel(doc.slot)} document`} className="h-[35rem] w-full bg-white" />
      ) : (
        <div className="h-[35rem] overflow-auto bg-white p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={doc.url} alt={`Uploaded ${slotLabel(doc.slot)}`} style={{ width: `${zoom}%` }} className="mx-auto h-auto max-w-none" />
        </div>
      )}
    </div>
  );
}

/**
 * While `active`: the browser asks before a reload or close, and in-app links ask
 * "Leave anyway?" (the App Router has no route-change event, so link clicks are caught first).
 */
function useLeaveGuard(active: boolean, message: string) {
  useEffect(() => {
    if (!active) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ""; // older browsers need it set
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || (url.pathname === location.pathname && url.hash)) return;
      if (!window.confirm(message)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [active, message]);
}

/** Per item: "Saving…", "Saved", or "Couldn't save — Retry" (with the reason). */
function SaveStatus({ state, onRetry }: { state?: { state: SaveState; error?: string }; onRetry: () => void }) {
  if (!state) return null;
  if (state.state === "saving") return <p className="ml-8 text-sm text-soft" role="status">Saving…</p>;
  if (state.state === "saved") return <p className="ml-8 flex items-center gap-1 text-sm text-link" role="status"><Check aria-hidden className="size-4" /> Saved</p>;
  return (
    <p className="ml-8 flex flex-wrap items-center gap-2 text-sm text-[#C62828]" role="alert">
      <CircleAlert aria-hidden className="size-4" /> Couldn’t save{state.error ? ` (${state.error})` : ""} —
      <button type="button" onClick={onRetry} className="font-medium text-link underline underline-offset-4">Retry</button>
    </p>
  );
}

export function CaseWorkspace({ data, meta }: { data: CaseData; meta?: ReactNode }) {
  const router = useRouter();
  const others = useOthersViewing(data.runId, data.me);
  const [docTab, setDocTab] = useState(data.documents[0]?.slot ?? "");
  const [ticks, setTicks] = useState<Ticks>(data.ticks);
  const [saveState, setSaveState] = useState<Record<string, { state: SaveState; error?: string }>>({});
  // Saves go out one at a time and the latest action wins (tick-queue.ts).
  const [queue] = useState(
    () =>
      new TickQueue<Ticks>(
        async (items) => {
          const r = await tickAction(data.runId, items);
          return r.ok ? r : { ok: false, error: r.error };
        },
        (key, state, res) => {
          setSaveState((s) => ({ ...s, [key]: { state, error: res?.error } }));
          if (res?.ticks) {
            const server = res.ticks;
            // Keep what is on screen for items whose newer action hasn't been confirmed yet.
            setTicks((prev) => {
              const next: Ticks = { ...server };
              for (const k of Object.keys(prev)) if (k !== key && queue.pending(k)) next[k] = prev[k];
              return next;
            });
          }
        },
      ),
  );
  const suggested = AI_TO_HUMAN[data.recommendation ?? ""] ?? null;
  const [decision, setDecision] = useState<"approved" | "rejected" | "pending" | null>(suggested);
  const [reason, setReason] = useState("");
  const [targets, setTargets] = useState<Set<string>>(() => new Set(data.findings.filter((f) => f.severity !== "info").map((f) => (f.evidence?.slot ? `doc:${f.evidence.slot}` : f.field ?? "")).filter((t) => REQUESTABLE.includes(t))));
  const [message, setMessage] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; field?: string } | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [reassignTo, setReassignTo] = useState("");
  const names = useMemo(() => Object.fromEntries(data.staff.map((s) => [s.id, s.name])), [data.staff]);
  const { on: dev } = useDevMode();
  // Document links are signed after the page appears (one batch), so opening a case is fast.
  const [urls, setUrls] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    let live = true;
    void documentUrlsAction(data.runId).then((r) => live && setUrls(r.ok ? r.urls : {}));
    return () => {
      live = false;
    };
  }, [data.runId]);

  const required = data.checklist.filter((i) => i.required);
  const missing = required.filter((i) => !ticks[i.key]?.checked);
  const overrides = !!suggested && !!decision && decision !== suggested;
  const reasonNeeded = overrides || decision === "rejected";
  const canAct = data.isOpen && !data.ownsVendor;
  const found = data.documents.find((d) => d.slot === docTab);
  const doc = found ? { ...found, url: urls === null ? null : urls[found.id] ?? "" } : undefined;
  const docBySlot = (slot: string) => data.documents.find((d) => d.slot === slot);
  const injection = data.findings.some((f) => f.check_code.startsWith("PROMPT_INJECTION"));
  const rec = REC_TEXT[data.recommendation ?? ""];

  // Section-level save state, and a warning before leaving while anything is unsaved (A3).
  const states = Object.values(saveState).map((x) => x.state);
  const unsaved = states.some((x) => x === "saving" || x === "error");
  const saveSummary = states.includes("saving")
    ? { text: "Saving changes…", tone: "muted" as const }
    : states.includes("error")
      ? { text: "Some changes weren’t saved — use Retry", tone: "bad" as const }
      : states.length
        ? { text: "All changes saved", tone: "ok" as const }
        : { text: "Saved on every tick", tone: "muted" as const };
  useLeaveGuard(unsaved, "Your checklist is still saving. Leave anyway?");
  // Page hidden or closing: send every unconfirmed tick with keepalive, so a fast reload keeps them.
  useEffect(() => {
    const flush = () => {
      const items = queue.unsaved();
      if (!items.length) return;
      void fetch("/api/checklist", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ runId: data.runId, items }) }).catch(() => {});
    };
    const onHidden = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [queue, data.runId]);

  function tick(key: string, checked: boolean) {
    setTicks((t) => ({ ...t, [key]: { checked, by: data.me.id, at: new Date().toISOString() } }));
    void queue.set(key, checked);
  }

  async function decide() {
    if (!decision) return;
    setBusy(true);
    setResult(null);
    const r = await decideAction({ runId: data.runId, decision, reason, request: decision === "pending" ? { targets: [...targets], message } : undefined, password: data.stepUp ? password : undefined });
    setBusy(false);
    setPassword("");
    if (r.ok) {
      setResult({ ok: true, text: `Decision recorded${r.overrodeAi ? " (it differs from the AI — your reason is logged)" : ""}. The vendor has been notified.` });
      router.refresh();
    } else setResult({ ok: false, text: r.error, field: r.field });
  }

  async function rerun(freshAi: boolean) {
    setBusy(true);
    const r = await rerunAction(data.runId, freshAi);
    setBusy(false);
    if (r.ok) router.push(`/reviewer/runs/${r.runId}`);
    else setResult({ ok: false, text: r.error });
  }

  const compare: { label: string; field: string; form: unknown; docs: { slot: string; field: string }[] }[] = [
    { label: "Legal name", field: "legal_name", form: data.form.legal_name, docs: [{ slot: "gst_certificate", field: "legal_name" }, { slot: "pan_card", field: "name" }, { slot: "incorporation_certificate", field: "company_name" }] },
    { label: "GSTIN", field: "gstin", form: data.form.gstin, docs: [{ slot: "gst_certificate", field: "gstin" }] },
    { label: "PAN", field: "pan", form: data.form.pan, docs: [{ slot: "pan_card", field: "pan" }, { slot: "incorporation_certificate", field: "pan" }] },
    { label: "CIN / LLPIN", field: "cin_or_llpin", form: data.form.cin_or_llpin, docs: [{ slot: "incorporation_certificate", field: "cin_or_llpin" }] },
    { label: "Account holder", field: "account_holder_name", form: data.bank?.holder_name, docs: [{ slot: "cancelled_cheque", field: "account_holder_name" }] },
    { label: "IFSC", field: "ifsc", form: data.bank?.ifsc, docs: [{ slot: "cancelled_cheque", field: "ifsc" }] },
  ];

  // ── the decision column (sticky on desktop)
  const decisionColumn = (
    <div className="grid content-start gap-8">
      <section aria-labelledby="chk-h" className="grid gap-4 rounded-3xl bg-lilac px-5 py-6 md:px-6">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="chk-h" className="text-2xl font-semibold text-ink">Checklist</h2>
          <span className={cn("text-sm", saveSummary.tone === "bad" ? "text-[#C62828]" : saveSummary.tone === "ok" ? "text-link" : "text-soft")} role="status" aria-live="polite">
            {saveSummary.text}
            <DevOnly> · v{data.checklistVersion ?? "?"}</DevOnly>
          </span>
        </div>
        <ul className="grid gap-3">
          {data.checklist.map((i) => (
            <li key={i.key}>
              <label className="flex cursor-pointer items-start gap-3 text-base text-ink">
                <input type="checkbox" className="mt-1" checked={!!ticks[i.key]?.checked} disabled={!canAct} onChange={(e) => void tick(i.key, e.target.checked)} />
                <span>
                  {i.label}
                  {!i.required && <span className="text-soft"> (optional)</span>}
                  {ticks[i.key]?.checked && saveState[i.key]?.state !== "saving" && <span className="block text-sm text-link">Ticked by {names[ticks[i.key].by] ?? "—"} · {ist(ticks[i.key].at)}</span>}
                </span>
              </label>
              <SaveStatus state={saveState[i.key]} onRetry={() => void queue.retry(i.key)} />
            </li>
          ))}
        </ul>
      </section>

      {canAct && (
        <section aria-labelledby="dec-h" className="grid gap-5">
          <h2 id="dec-h" className="text-2xl font-semibold text-ink">Decision</h2>
          <fieldset className="grid gap-3">
            <legend className="sr-only">Decision</legend>
            {(["approved", "rejected", "pending"] as const).map((d) => (
              <label key={d} className={cn("flex cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-base text-ink transition-colors", decision === d ? "border-ink bg-white ring-1 ring-ink" : "border-line bg-white hover:bg-fill")}>
                <input type="radio" name="decision" checked={decision === d} onChange={() => setDecision(d)} />
                <span className="flex-1 font-medium">{d === "approved" ? "Approve" : d === "rejected" ? "Reject" : "Request info from the vendor"}</span>
                {d === suggested && <span className="rounded-full bg-mint px-3 py-0.5 text-sm text-link">AI suggests</span>}
              </label>
            ))}
          </fieldset>

          {decision === "approved" && required.length > 0 && (
            <div className="grid gap-2">
              <p className={cn("text-base", missing.length ? "text-[#9A5B00]" : "text-link")}>
                {missing.length ? `Tick ${required.length} required items to approve (${required.length - missing.length} of ${required.length} done)` : `All ${required.length} required items ticked`}
              </p>
              <div className="h-2 overflow-hidden rounded-full bg-track" role="progressbar" aria-valuemin={0} aria-valuemax={required.length} aria-valuenow={required.length - missing.length} aria-label="Checklist progress">
                <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${((required.length - missing.length) / required.length) * 100}%` }} />
              </div>
            </div>
          )}
          {decision === "approved" && data.recommendation === "reject" && data.me.role !== "admin" && <p className="text-base text-[#C62828]">Approving against a blocker needs an admin.</p>}
          {decision === "pending" && (
            <div className="grid gap-3">
              <p className="text-base text-ink">What must the vendor change? Only these become editable for them.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {REQUESTABLE.map((t) => (
                  <label key={t} className="flex cursor-pointer items-center gap-2 text-base">
                    <input type="checkbox" checked={targets.has(t)} onChange={(e) => setTargets((s) => { const n = new Set(s); if (e.target.checked) n.add(t); else n.delete(t); return n; })} />
                    {targetLabel(t)}
                  </label>
                ))}
              </div>
              <label htmlFor="req-msg" className="text-base font-medium">Message the vendor will see</label>
              <textarea id="req-msg" value={message} onChange={(e) => setMessage(e.target.value)} rows={2} className={textareaClass} aria-invalid={result?.field === "request" || undefined} placeholder="One line per item, starting with the item’s name" />
            </div>
          )}
          <div className="grid gap-2">
            <label htmlFor="reason" className="text-base font-medium">
              Reason (internal){reasonNeeded ? <span className="text-[#C62828]"> · required {overrides ? "— differs from the AI" : "to reject"}</span> : <span className="font-normal text-soft"> (optional)</span>}
            </label>
            <textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className={textareaClass} aria-invalid={result?.field === "reason" || undefined} />
          </div>
          <div className="z-10 grid gap-3 border-t border-dotted border-[#9A9A9A] bg-white pt-4 pb-1 lg:sticky lg:bottom-0">
            {data.stepUp && (
              <div className="grid gap-2">
                <label htmlFor="stepup" className="text-base font-medium">Re-enter your password to confirm</label>
                <input id="stepup" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={result?.field === "password" || undefined} />
              </div>
            )}
            {/* What still blocks the button, directly above it. */}
            {decision === "approved" && missing.length > 0 && <p className="text-sm text-soft">Tick {missing.length === 1 ? "the last required checklist item" : `the ${missing.length} required checklist items`} to enable Approve.</p>}
            {data.stepUp && !password && decision && (decision !== "approved" || missing.length === 0) && (
              <p className="text-sm text-soft">Re-enter your password to enable {decision === "approved" ? "Approve" : decision === "rejected" ? "Confirm rejection" : "Send to vendor"}.</p>
            )}
            <button type="button" className={btn("dark", "lg", "h-14 w-full text-lg")} disabled={busy || !decision || (decision === "approved" && missing.length > 0) || (data.stepUp && !password)} onClick={() => void decide()}>
              {busy ? "Saving…" : decision === "rejected" ? "Confirm rejection" : decision === "pending" ? "Send to vendor" : "Approve"}
            </button>
            {decision === "rejected" && <p className="text-sm text-soft">The vendor sees only: “We couldn’t verify your details. Our team will contact you.”</p>}
            {decision === "approved" && data.msme?.paymentTermsDays && <p className="text-sm text-link">On approval, MSME payment terms (15 days, up to 45 with an agreement) are flagged for payments.</p>}
          </div>
        </section>
      )}
      {result && (
        <p role={result.ok ? "status" : "alert"} className={cn("flex items-start gap-2 text-base", result.ok ? "text-link" : "text-[#C62828]")}>
          {result.ok ? <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0" /> : <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />} {result.text}
        </p>
      )}
    </div>
  );

  return (
    <div className="grid gap-8">
      {/* AI recommendation: the biggest thing on the page */}
      <div className={cn("rounded-3xl px-6 py-6 md:px-8", data.recommendation === "reject" ? "bg-[#FDECEC]" : data.recommendation === "approve" ? "bg-mint" : "bg-[#FFF4E0]")}>
        <p className="flex items-start gap-3 text-2xl font-semibold text-ink md:text-[1.875rem] md:leading-[2.5rem]">
          {data.recommendation === "reject" ? <CircleAlert aria-hidden className="mt-1 size-8 shrink-0 text-[#C62828]" /> : data.recommendation === "approve" ? <CircleCheck aria-hidden className="mt-1 size-8 shrink-0 text-brand" /> : <UserRound aria-hidden className="mt-1 size-8 shrink-0 text-[#9A5B00]" />}
          <span>
            {rec?.title ?? "No recommendation recorded"}
            {rec && <span className="mt-1 block text-lg font-normal text-ink/80">{rec.sub}</span>}
          </span>
        </p>
        {data.reasons.length > 0 && <ul className="mt-3 grid list-disc gap-1 pl-16 text-base text-ink">{data.reasons.map((r) => <li key={r}>{plainText(r)}</li>)}</ul>}
      </div>
      {/* A quieter metadata row under the recommendation: deadline · owner · priority · version. */}
      {meta}
      {others.length > 0 && (
        <p role="status" className="flex items-center gap-2 text-base text-link">
          <Eye aria-hidden className="size-5" strokeWidth={1.75} /> {others.join(", ")} {others.length === 1 ? "is" : "are"} also reviewing this case right now.
        </p>
      )}
      {!data.isOpen && (
        <p role="status" className="flex items-center gap-2 text-base text-soft">
          <Info aria-hidden className="size-5" strokeWidth={1.75} /> This case is closed for decisions{data.isLatest ? "" : " — the vendor has sent a newer version"}.
        </p>
      )}
      {data.ownsVendor && <p role="alert" className="border-l-4 border-[#C62828] py-1 pl-4 text-base text-[#C62828]">You submitted or invited this vendor, so someone else must review and approve it.</p>}
      {injection && (
        <p role="alert" className="flex items-start gap-3 rounded-2xl bg-[#C62828] px-5 py-4 text-base font-medium text-white md:text-lg">
          <CircleAlert aria-hidden className="mt-0.5 size-6 shrink-0" strokeWidth={2} /> A document contains text that tries to instruct the system. It had no effect on the checks — decide on the evidence only.
        </p>
      )}
      {data.flags.length > 0 && (
        <div role="alert" className="border-l-4 border-[#E08A00] py-1 pl-4 text-base text-ink">
          <p className="flex items-center gap-2 font-semibold"><Flag aria-hidden className="size-5 text-[#9A5B00]" strokeWidth={1.75} /> Risk flags on this vendor</p>
          <ul className="mt-1 list-disc pl-5">
            {data.flags.map((f) => <li key={f.id}>{checkLabel(f.code)} — {f.note}<DevOnly> <span className="text-sm text-soft">({f.code})</span></DevOnly></li>)}
          </ul>
        </div>
      )}


      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(22.5rem,27.5rem)]">
        {/* Decision column first on phones, on the right (sticky) on desktop */}
        {/* The grid item itself is sticky (it sits in the tall row), so it stays in view while the
            evidence on the left scrolls. It scrolls on its own if it is taller than the window. */}
        {/* Height = the visible viewport (dvh, so browser toolbars don't cut it off) minus the sticky
            header (4rem + gap) and the fixed footer (3.5rem); the panel scrolls on its own and keeps the
            password + Approve pinned at its bottom, never under the footer. */}
        <div className="lg:sticky lg:top-20 lg:order-2 lg:max-h-[calc(100dvh-10rem)] lg:self-start lg:overflow-y-auto lg:overscroll-contain lg:pr-1">{decisionColumn}</div>

        <div className="grid min-w-0 gap-10 lg:order-1">
          {/* ── a short summary before the evidence */}
          <section aria-labelledby="found-h" className="grid gap-3">
            <H2 id="found-h">What the checks found</H2>
            {data.findings.some((f) => f.severity !== "info") ? (
              <ul className="grid gap-1.5 text-base text-ink md:text-lg">
                {data.findings
                  .filter((f) => f.severity !== "info")
                  .map((f) => (
                    <li key={f.id} className="flex flex-wrap items-baseline gap-x-3">
                      <span className={cn("text-sm font-medium", f.severity === "blocker" ? "text-[#C62828]" : f.severity === "fixable" ? "text-[#9A5B00]" : "text-soft")}>{SEVERITY_LABEL[f.severity]}</span>
                      {checkLabel(f.check_code)}
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="text-base text-ink md:text-lg">Nothing needed a person — every check passed.</p>
            )}
            <a href="#findings" className="justify-self-start text-base font-medium text-link underline underline-offset-4">Evidence for each finding ↓</a>
          </section>

          {/* ── documents */}
          <section aria-labelledby="docs-h" className="grid min-w-0 gap-4">
            <H2 id="docs-h">Documents</H2>
            <div role="tablist" aria-label="Documents" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {data.documents.map((d) => (
                <button key={d.id} role="tab" aria-selected={d.slot === docTab} onClick={() => setDocTab(d.slot)} className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-base whitespace-nowrap", d.slot === docTab ? "border-ink bg-ink text-white" : "border-[#C9C9C9] bg-white hover:bg-fill")}>
                  {slotLabel(d.slot)}
                  {d.detectedType && d.detectedType !== d.slot ? <><TriangleAlert aria-hidden className="size-4 text-[#E08A00]" /><span className="sr-only"> (looks like a different document)</span></> : null}
                </button>
              ))}
              {!data.documents.length && <p className="text-base text-soft">No documents were uploaded.</p>}
            </div>
            {doc && (
              <div role="tabpanel" className="grid gap-4">
                <DocViewer key={`${doc.id}-${doc.url ? 1 : 0}`} doc={doc} />
                <p className="text-sm text-soft">
                  Read as: <span className="text-ink">{doc.detectedType ? slotLabel(doc.detectedType) : "not read"}</span>
                  {doc.detectedType && doc.detectedType !== doc.slot ? <span className="text-[#C62828]"> (uploaded as {slotLabel(doc.slot)})</span> : null}
                  {doc.pages ? ` · ${doc.pages} page${doc.pages === 1 ? "" : "s"}` : ""}
                  <DevOnly>
                    {doc.blurScore !== null ? ` · blur score ${doc.blurScore}` : ""} · link valid 5 minutes
                  </DevOnly>
                </p>
                {Object.keys(doc.fields).length > 0 && (
                  <div className="grid gap-2">
                    <h3 className="text-lg font-semibold text-ink">Fields read from this document</h3>
                    <ul className="grid">
                      {Object.entries(doc.fields).map(([k, f]) => {
                        const shown = k === "account_number" && f.value ? maskedAccount(f.value.replace(/\D/g, "").slice(-4)) : display(k, f.value);
                        const pct = Math.round(f.confidence * 100);
                        return (
                          <li key={k} className="grid gap-1 border-b border-dotted border-[#C9C9C9] py-3 sm:grid-cols-[minmax(0,11.25rem)_minmax(0,1fr)_auto] sm:gap-x-6">
                            <span className="text-sm text-soft">{fieldLabel(k)}</span>
                            <span className="min-w-0 text-base text-ink">
                              {shown || "—"}
                              {f.snippet && k !== "account_number" && (
                                <span className="mt-1 block border-l-2 border-[#C9C9C9] pl-3 text-sm text-soft">
                                  “<Highlight text={f.snippet} value={f.value} />”{f.page ? ` · page ${f.page}` : ""}
                                </span>
                              )}
                            </span>
                            <span className={cn("justify-self-start rounded-full px-2.5 py-0.5 text-sm tabular-nums", pct < 60 ? "bg-[#FDECEC] text-[#C62828]" : "bg-mint text-link")}>{pct}%</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {doc.suspicious.length > 0 && (
                  <div className="border-l-4 border-[#C62828] py-1 pl-4 text-base">
                    <p className="font-semibold">Instructions found inside this document (ignored):</p>
                    {doc.suspicious.map((t) => <p key={t}>“{t}”</p>)}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* ── typed vs documents */}
          <Block title="Typed vs documents">
            <div className="grid">
              <div aria-hidden className="hidden gap-x-6 pb-2 text-sm text-soft sm:grid sm:grid-cols-[minmax(0,9.375rem)_minmax(0,1fr)_minmax(0,1fr)]">
                <span>Field</span>
                <span>Vendor typed</span>
                <span>Documents agree?</span>
              </div>
              {compare.map((row) => {
                const found = row.docs.map((s) => ({ s, f: docBySlot(s.slot)?.fields[s.field] })).filter((x) => x.f?.value);
                const matches = found.filter((x) => norm(x.f!.value) === norm(row.form)).length;
                const allMatch = found.length > 0 && matches === found.length;
                return (
                  <div key={row.label} className="grid gap-x-6 gap-y-1 border-t border-dotted border-[#C9C9C9] py-3 sm:grid-cols-[minmax(0,9.375rem)_minmax(0,1fr)_minmax(0,1fr)]">
                    <span className="text-sm text-soft sm:text-base">{row.label}</span>
                    <span className="min-w-0 text-base break-words text-ink">{display(row.field, String(row.form ?? "")) || "—"}</span>
                    <div className="min-w-0 text-base">
                      {!found.length ? (
                        <span className="text-soft">Not on any document</span>
                      ) : (
                        <details>
                          <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
                            {allMatch ? <CircleCheck aria-hidden className="size-5 text-brand" /> : <X aria-hidden className="size-5 text-[#C62828]" strokeWidth={2.5} />}
                            <span className={allMatch ? "text-link" : "text-[#C62828]"}>
                              {allMatch ? `${found.length} document${found.length === 1 ? "" : "s"} match` : `${found.length - matches} of ${found.length} differ${found.length - matches === 1 ? "s" : ""}`}
                            </span>
                            <span className="text-sm text-soft underline underline-offset-4">show details</span>
                          </summary>
                          <ul className="mt-2 grid gap-1 text-sm">
                            {found.map(({ s, f }) => (
                              <li key={s.slot + s.field} className="flex flex-wrap gap-x-2">
                                {norm(f!.value) === norm(row.form) ? <Check aria-hidden className="size-4 text-brand" /> : <X aria-hidden className="size-4 text-[#C62828]" />}
                                <span className="text-ink">{display(row.field, f!.value)}</span>
                                <span className="text-soft">· {slotLabel(s.slot)} · {Math.round(f!.confidence * 100)}%</span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  </div>
                );
              })}
              <div className="grid gap-x-6 gap-y-1 border-t border-dotted border-[#C9C9C9] py-3 sm:grid-cols-[minmax(0,9.375rem)_minmax(0,1fr)_minmax(0,1fr)]">
                <span className="text-sm text-soft sm:text-base">Account number</span>
                <span className="text-base text-ink">
                  {account ? group4(account) : maskedAccount(data.bank?.account_last4) || "—"}
                  {data.me.role === "admin" && !account && data.bank && (
                    <button type="button" className="ml-3 text-sm font-medium text-link underline underline-offset-4" onClick={async () => { const r = await revealAccountAction(data.vendor.id); if (r.ok) setAccount(r.number); }}>
                      Show full (logged)
                    </button>
                  )}
                </span>
                <span className="text-base text-soft">Cheque: {docBySlot("cancelled_cheque")?.fields.account_number?.value ? maskedAccount(docBySlot("cancelled_cheque")!.fields.account_number.value!.replace(/\D/g, "").slice(-4)) : "—"}</span>
              </div>
            </div>
            {data.bankMatch?.score !== undefined && (
              <p className="mt-3 text-base text-ink">
                Name match: “{data.bankMatch.legalName?.raw}” vs “{data.bankMatch.holderName?.raw}” — <strong>{Math.round((data.bankMatch.score ?? 0) * 100)}% similar</strong>
                <DevOnly>
                  <span className="block text-sm text-soft">Normalised “{data.bankMatch.legalName?.normalized}” / “{data.bankMatch.holderName?.normalized}” · band {data.bankMatch.band}</span>
                </DevOnly>
              </p>
            )}
          </Block>

          {/* ── findings */}
          <Block id="findings" title={`Findings in detail (${data.findings.filter((f) => f.severity !== "info").length})`}>
            {data.findings.length === 0 ? (
              <p className="text-lg text-ink/90">Nothing — every check passed.</p>
            ) : (
              <ul className="grid gap-3">
                {data.findings.map((f) => (
                  <li key={f.id} className={cn("rounded-r-2xl border-l-4 bg-lilac py-3 pr-4 pl-4 text-base", SEV_STYLE[f.severity])}>
                    <p className="flex flex-wrap items-center gap-x-2">
                      <span aria-hidden>{SEV_ICON[f.severity]}</span>
                      <strong>{checkLabel(f.check_code)}</strong>
                      <span className="text-sm text-soft">· {SEVERITY_LABEL[f.severity]}</span>
                      <DevOnly><span className="text-sm text-soft">· {f.check_code} · {f.stage_key}</span></DevOnly>
                    </p>
                    <p className="mt-1">{plainFinding(f.internal_message ?? "")}</p>
                    {plainFinding(f.internal_message ?? "") !== (f.internal_message ?? "") && <DevOnly><p className="mt-1 text-sm text-soft">{f.internal_message}</p></DevOnly>}
                    {(f.expected || f.actual) && <p className="mt-1 text-sm">Expected <span className="text-ink">{f.expected ?? "—"}</span> · found <span className="text-ink">{f.actual ?? "—"}</span></p>}
                    {f.evidence?.snippet && plainFinding(f.evidence.snippet) && <p className="mt-1 text-sm text-soft">{f.evidence.slot ? `Source: ${slotLabel(f.evidence.slot)}${f.evidence.page ? `, page ${f.evidence.page}` : ""} — ` : "Details: "}“{plainFinding(f.evidence.snippet)}”</p>}
                    <p className="mt-1 text-sm text-soft">Vendor sees: {f.vendor_message ? `“${f.vendor_message}”` : "nothing (internal only)"}</p>
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {/* ── priority + business need */}
          <div className="grid gap-10 md:grid-cols-2">
            <Block title={`Priority ${data.priority.score}/100`}>
              <ul className="grid gap-2 text-base">
                {data.priority.reasons.map((r) => (
                  <li key={r.signal}>
                    <span className="inline-block w-10 font-semibold text-ink tabular-nums">+{r.points}</span> {r.signal} <span className="text-soft">— {plainText(r.detail)}</span>
                  </li>
                ))}
                {!data.priority.reasons.length && <li className="text-soft">No priority signals.</li>}
              </ul>
              <Insight className="mt-4">Priority changes the queue order only — this case gets exactly the same checks.</Insight>
            </Block>
            <Block title="Business need">
              {data.invite ? (
                <div className="grid gap-2 text-base">
                  <p>Requested by <strong>{data.invite.requester}</strong> for <strong>{data.invite.category}</strong>, needed by <strong>{plainText(data.invite.neededBy)}</strong>.</p>
                  <p className="text-soft">“{data.invite.reason}”</p>
                  {data.invite.urgent && <p className="text-[#9A5B00]">Urgent: “{data.invite.urgent}”</p>}
                  <p className="text-soft">Expected yearly spend ₹{data.invite.spend.toLocaleString("en-IN")} ({data.invite.spendStatus === "confirmed" ? "confirmed by an admin" : data.invite.spendStatus === "unverified" ? "waiting for an admin" : "no confirmation needed"}). The requester can’t review this vendor.</p>
                </div>
              ) : (
                <p className="text-base text-soft">The vendor signed up directly — no employee invite, so no business-need priority.</p>
              )}
            </Block>
          </div>

          {data.msme && (
            <Block title="MSME (Udyam)">
              <p className="text-base text-ink">
                {data.msme.verified ? `Verified ${data.msme.class}${data.msme.activity ? ` · ${data.msme.activity}` : ""}` : "Not verified"}
                {data.msme.number ? ` · ${data.msme.number}` : ""}
                {data.msme.claimed && data.msme.claimed !== data.msme.class ? ` · vendor claimed ${data.msme.claimed}` : ""}
              </p>
              {data.msme.paymentTermsDays && (
                <p className="mt-2 flex items-start gap-2 text-base">
                  <Scale aria-hidden className="mt-0.5 size-5 shrink-0 text-link" strokeWidth={1.75} />
                  <span><strong>MSME payment terms apply:</strong> pay within 15 days, or up to 45 days with a written agreement (MSMED Act s.15; Income-tax deduction rule). Informational, not legal advice.</span>
                </p>
              )}
            </Block>
          )}

          {data.reviews.length > 0 && (
            <Block title="Decisions on this run">
              <ul className="grid gap-2 text-base">
                {data.reviews.map((r) => (
                  <li key={r.created_at}>{ist(r.created_at)} · <strong>{r.decision === "approved" ? "Approved" : r.decision === "rejected" ? "Rejected" : r.decision === "pending" ? "Asked the vendor for fixes" : r.decision}</strong> by {r.reviewer}{r.overrode_ai ? " (differs from the AI)" : ""}{r.reason ? ` — “${r.reason}”` : ""}</li>
                ))}
              </ul>
            </Block>
          )}

          <Block
            title="Case actions"
            action={
              <>
                <button type="button" className={btn("outline", "md")} disabled={busy || !data.isLatest} onClick={() => void rerun(false)}>Re-run checks</button>
                <button type="button" className={btn("outline", "md")} disabled={busy || !data.isLatest} onClick={() => void rerun(true)}>Re-run and re-read documents</button>
              </>
            }
          >
            <p className="text-base text-soft">“Re-run checks” repeats every check on the same files and reuses what the AI already read; documents the AI couldn’t read are read again.</p>
            {data.me.role === "admin" && data.isOpen && (
              <div className="mt-4 flex flex-wrap items-center gap-3 text-base">
                <label htmlFor="reassign">Reassign to</label>
                <select id="reassign" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
                  <option value="">Choose…</option>
                  {data.staff.filter((s) => s.id !== data.assignedTo).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" className={btn("outline", "md")} disabled={!reassignTo || busy} onClick={async () => { const r = await reassignAction(data.runId, reassignTo); setResult(r.ok ? { ok: true, text: "Reassigned; the new owner has been notified." } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }}>
                  Reassign
                </button>
              </div>
            )}
            {data.demoMode && dev && data.isOpen && (
              <div className="hv-gradient mt-5 grid gap-3 rounded-2xl p-5 text-base">
                <p className="text-[#3F3F3F]"><span className="font-medium">Demo (E15)</span> – move this case along its deadline and run the 15-minute check now.</p>
                <div className="flex flex-wrap gap-2">
                  {[["55 %", 0.55], ["85 %", 0.85], ["Breach (105 %)", 1.05]].map(([label, f]) => (
                    <button key={String(label)} type="button" className={btn("soft", "sm")} disabled={busy} onClick={async () => { setBusy(true); const r = await demoAgeAction(data.runId, Number(f)); setBusy(false); setResult(r.ok ? { ok: true, text: `Deadline check ran: ${r.report.reminders} reminder, ${r.report.urgent} urgent, ${r.report.breaches} escalation, ${r.report.duplicatesSkipped} already sent.` } : { ok: false, text: r.error }); router.refresh(); }}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Block>
        </div>
      </div>
    </div>
  );
}
