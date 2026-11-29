"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CircleAlert, CircleCheck, Eye, Flag, Info, Scale, TriangleAlert, UserRound, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useDevMode } from "@/components/hv/dev-mode";
import { group4, maskedAccount } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FIELD_LABELS, SLOT_INFO, type DocumentSlot, type FieldKey } from "@/lib/vendor/form";
import type { ChecklistItem, Ticks } from "@/lib/review/case";
import { decideAction, demoAgeAction, reassignAction, rerunAction, revealAccountAction, tickAction } from "./actions";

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
const SEV_STYLE: Record<string, string> = {
  blocker: "border-l-[#C62828]",
  review: "border-l-ink",
  fixable: "border-l-[#E08A00]",
  info: "border-l-[#BDBDBD]",
};
const SEV_ICON: Record<string, ReactNode> = {
  blocker: <CircleAlert className="size-5 text-[#C62828]" strokeWidth={1.75} />,
  review: <UserRound className="size-5 text-ink" strokeWidth={1.75} />,
  fixable: <TriangleAlert className="size-5 text-[#9A5B00]" strokeWidth={1.75} />,
  info: <Info className="size-5 text-soft" strokeWidth={1.75} />,
};
const SEV_WORD: Record<string, string> = { blocker: "Blocker", review: "Needs a person", fixable: "Vendor can fix", info: "Note" };
const textareaClass = "w-full rounded-xl border border-line bg-white p-3 text-base text-ink outline-none focus:border-ink focus:ring-2 focus:ring-brand/25";
const REC_TEXT: Record<string, string> = {
  approve: "AI recommends approve — every check passed.",
  reject: "AI recommends REJECT — a blocker was found. The vendor has been told nothing yet; your confirmation is required before they are.",
  review: "Needs a human decision — the checks found things only a person can judge.",
  request_info: "AI recommends asking the vendor for fixes.",
};
const AI_TO_HUMAN: Record<string, "approved" | "rejected" | "pending"> = { approve: "approved", reject: "rejected", request_info: "pending" };
const REQUESTABLE = ["legal_name", "gstin", "pan", "cin_or_llpin", "address_line", "bank.holder_name", "bank.ifsc", "bank.account_number", "doc:gst_certificate", "doc:pan_card", "doc:cancelled_cheque", "doc:incorporation_certificate"];
const targetLabel = (t: string) => (t.startsWith("doc:") ? SLOT_INFO[t.slice(4) as DocumentSlot].label : FIELD_LABELS[t as FieldKey]);
const ist = (iso: string) => `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST`;
const norm = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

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

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="grid gap-4 rounded-[28px] bg-lilac px-5 py-6 md:px-8 md:py-8" aria-label={title}>
      <div className="flex items-center gap-4">
        <h2 className="flex flex-1 items-center gap-4 text-base font-medium tracking-wide text-ink uppercase md:text-lg">
          <span className="shrink-0">{title}</span>
          <span aria-hidden className="h-0 flex-1 border-t border-dashed border-[#BDBDBD]" />
        </h2>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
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

export function CaseWorkspace({ data }: { data: CaseData }) {
  const router = useRouter();
  const others = useOthersViewing(data.runId, data.me);
  const [docTab, setDocTab] = useState(data.documents[0]?.slot ?? "");
  const [ticks, setTicks] = useState<Ticks>(data.ticks);
  const [tickError, setTickError] = useState<string | null>(null);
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

  const missing = data.checklist.filter((i) => i.required && !ticks[i.key]?.checked);
  const overrides = !!suggested && !!decision && decision !== suggested;
  const reasonNeeded = overrides || decision === "rejected";
  const canAct = data.isOpen && !data.ownsVendor;
  const doc = data.documents.find((d) => d.slot === docTab);
  const docBySlot = (slot: string) => data.documents.find((d) => d.slot === slot);
  const injection = data.findings.some((f) => f.check_code.startsWith("PROMPT_INJECTION"));

  async function tick(key: string, checked: boolean) {
    setTickError(null);
    setTicks((t) => ({ ...t, [key]: { checked, by: data.me.id, at: new Date().toISOString() } }));
    const r = await tickAction(data.runId, key, checked);
    if (r.ok) setTicks(r.ticks);
    else {
      setTickError(r.error);
      setTicks((t) => ({ ...t, [key]: { ...t[key], checked: !checked } }));
    }
  }

  async function decide() {
    if (!decision) return;
    setBusy(true);
    setResult(null);
    const r = await decideAction({ runId: data.runId, decision, reason, request: decision === "pending" ? { targets: [...targets], message } : undefined, password: data.stepUp ? password : undefined });
    setBusy(false);
    setPassword("");
    if (r.ok) {
      setResult({ ok: true, text: `Decision recorded${r.overrodeAi ? " (overrides the AI recommendation — your reason is logged)" : ""}. The vendor has been notified.` });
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

  const compare: { label: string; form: unknown; docs: { slot: string; field: string }[] }[] = [
    { label: "Legal name", form: data.form.legal_name, docs: [{ slot: "gst_certificate", field: "legal_name" }, { slot: "pan_card", field: "name" }, { slot: "incorporation_certificate", field: "company_name" }] },
    { label: "GSTIN", form: data.form.gstin, docs: [{ slot: "gst_certificate", field: "gstin" }] },
    { label: "PAN", form: data.form.pan, docs: [{ slot: "pan_card", field: "pan" }, { slot: "incorporation_certificate", field: "pan" }] },
    { label: "CIN / LLPIN", form: data.form.cin_or_llpin, docs: [{ slot: "incorporation_certificate", field: "cin_or_llpin" }] },
    { label: "Account holder", form: data.bank?.holder_name, docs: [{ slot: "cancelled_cheque", field: "account_holder_name" }] },
    { label: "IFSC", form: data.bank?.ifsc, docs: [{ slot: "cancelled_cheque", field: "ifsc" }] },
  ];

  return (
    <div className="grid gap-4">
      {others.length > 0 && (
        <p role="status" className="flex items-center gap-2 text-base text-link">
          <Eye aria-hidden className="size-5" strokeWidth={1.75} /> {others.join(", ")} {others.length === 1 ? "is" : "are"} also reviewing this case right now.
        </p>
      )}
      {!data.isOpen && (
        <p role="status" className="flex items-center gap-2 text-base text-soft">
          <Info aria-hidden className="size-5" strokeWidth={1.75} />
          This case is not open for a decision (vendor status: {data.vendor.status.replace("_", " ")}{data.isLatest ? "" : "; the vendor has a newer submission"}).
        </p>
      )}
      {data.ownsVendor && <p role="alert" className="border-l-4 border-[#C62828] py-1 pl-4 text-base text-[#C62828]">You submitted or invited this vendor, so someone else must review and approve it (separation of duties).</p>}
      {injection && (
        <p role="alert" className="flex items-start gap-3 rounded-2xl bg-[#C62828] px-5 py-4 text-base font-medium text-white md:text-lg">
          <CircleAlert aria-hidden className="mt-0.5 size-6 shrink-0" strokeWidth={2} /> A document contains text that tries to instruct the system (prompt injection). It had no effect on the checks — decide on the evidence only.
        </p>
      )}
      {data.flags.length > 0 && (
        <div role="alert" className="border-l-4 border-[#E08A00] py-1 pl-4 text-base text-ink">
          <p className="flex items-center gap-2 font-semibold"><Flag aria-hidden className="size-5 text-[#9A5B00]" strokeWidth={1.75} /> Risk flags on this vendor</p>
          <ul className="list-disc pl-5">
            {data.flags.map((f) => <li key={f.id}><span className="font-mono text-xs">{f.code}</span> — {f.note}</li>)}
          </ul>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Section title={`Priority ${data.priority.score}/100 · why`}>
          <ul className="grid gap-1.5 text-base">
            {data.priority.reasons.map((r) => (
              <li key={r.signal}><span className="inline-block w-10 font-semibold text-ink tabular-nums">+{r.points}</span> {r.signal} <span className="text-soft">— {r.detail}</span></li>
            ))}
            {!data.priority.reasons.length && <li className="text-soft">No priority signals.</li>}
          </ul>
          <p className="text-xs text-soft">Priority changes the queue order only — this case gets exactly the same checks.</p>
        </Section>
        <Section title={data.invite ? "Business need (invite)" : "Business need"}>
          {data.invite ? (
            <div className="grid gap-2 text-base">
              <p>Requested by <strong>{data.invite.requester}</strong> for <strong>{data.invite.category}</strong>, needed by <strong>{data.invite.neededBy}</strong>.</p>
              <p className="text-soft">“{data.invite.reason}”</p>
              {data.invite.urgent && <p className="text-[#9A5B00]">Urgent: “{data.invite.urgent}”</p>}
              <p className="text-xs text-soft">Expected yearly spend ₹{data.invite.spend.toLocaleString("en-IN")} ({data.invite.spendStatus.replace("_", " ")}). The requester can&apos;t review or approve this vendor.</p>
            </div>
          ) : (
            <p className="text-sm text-soft">Self-signup — no employee invite, so no business-need priority.</p>
          )}
        </Section>
      </div>
      {data.msme && (
        <div className={cn("py-1 pl-4 text-base", data.msme.paymentTermsDays ? "border-l-4 border-brand" : "border-l-4 border-[#BDBDBD]")}>
          <p className="font-semibold">
            MSME (Udyam): {data.msme.verified ? `verified ${data.msme.class}${data.msme.activity ? ` · ${data.msme.activity}` : ""}` : "not verified"}
            {data.msme.number ? <span className="font-mono font-normal"> · {data.msme.number}</span> : null}
            {data.msme.claimed && data.msme.claimed !== data.msme.class ? <span className="font-normal"> · vendor claimed {data.msme.claimed}</span> : null}
          </p>
          {data.msme.paymentTermsDays && (
            <p className="mt-1 flex items-start gap-2">
              <Scale aria-hidden className="mt-0.5 size-5 shrink-0 text-link" strokeWidth={1.75} /> <span><strong>MSME payment terms apply:</strong> pay within 15 days, or up to 45 days with a written agreement (MSMED Act s.15; Income-tax deduction rule). Stored on the vendor for the ERP push. Informational, not legal advice.</span>
            </p>
          )}
        </div>
      )}
      <div className={cn("border-l-8 py-2 pl-5", data.recommendation === "reject" ? "border-[#C62828]" : data.recommendation === "approve" ? "border-brand" : "border-[#E08A00]")}>
        <p className="flex items-start gap-3 text-xl font-semibold text-ink md:text-2xl">
          {data.recommendation === "reject" ? <CircleAlert aria-hidden className="mt-1 size-6 shrink-0 text-[#C62828]" /> : data.recommendation === "approve" ? <CircleCheck aria-hidden className="mt-1 size-6 shrink-0 text-brand" /> : <UserRound aria-hidden className="mt-1 size-6 shrink-0 text-[#9A5B00]" />}
          {REC_TEXT[data.recommendation ?? ""] ?? "No recommendation recorded."}
        </p>
        {data.reasons.length > 0 && <ul className="mt-2 grid list-disc gap-1 pl-14 text-base text-ink">{data.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ── Left: documents */}
        <div className="grid content-start gap-3 lg:sticky lg:top-4">
          <div role="tablist" aria-label="Documents" className="flex flex-wrap gap-2">
            {data.documents.map((d) => (
              <button key={d.id} role="tab" aria-selected={d.slot === docTab} onClick={() => setDocTab(d.slot)} className={cn("inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm md:text-base", d.slot === docTab ? "border-ink bg-ink text-white" : "border-[#C9C9C9] bg-white hover:bg-fill")}>
                {SLOT_INFO[d.slot as DocumentSlot]?.label ?? d.slot}
                {d.detectedType && d.detectedType !== d.slot ? <><TriangleAlert aria-hidden className="size-4 text-[#E08A00]" /><span className="sr-only"> (looks like a different document)</span></> : ""}
              </button>
            ))}
            {!data.documents.length && <p className="text-sm text-soft">No documents were uploaded.</p>}
          </div>
          {doc && (
            <div role="tabpanel" className="grid gap-2">
              {doc.url ? (
                doc.mime === "application/pdf" ? (
                  <iframe src={doc.url} title={`${doc.slot} document`} className="h-[560px] w-full rounded-2xl border border-line bg-white" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={doc.url} alt={`Uploaded ${doc.slot}`} className="max-h-[560px] w-full rounded-2xl border border-line bg-white object-contain" />
                )
              ) : (
                <p className="text-sm text-soft">Preview unavailable.</p>
              )}
              <p className="text-xs text-soft">
                Read as: <strong>{doc.detectedType ?? "not read"}</strong>
                {doc.detectedType && doc.detectedType !== doc.slot ? <span className="text-[#C62828]"> (uploaded as {doc.slot})</span> : null}
                {doc.pages ? ` · ${doc.pages} page(s)` : ""}
                {doc.blurScore !== null ? ` · blur score ${doc.blurScore}` : ""} · link valid 5 minutes
              </p>
              {Object.keys(doc.fields).length > 0 && (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-soft">
                    <tr><th className="py-1 pr-2 font-medium">Field</th><th className="py-1 pr-2 font-medium">Value read</th><th className="py-1 pr-2 font-medium">Conf.</th><th className="py-1 font-medium">Source (page · snippet)</th></tr>
                  </thead>
                  <tbody>
                    {Object.entries(doc.fields).map(([k, f]) => {
                      const shown = k === "account_number" && f.value ? maskedAccount(f.value.replace(/\D/g, "").slice(-4)) : k === "ifsc" ? group4(f.value) : f.value;
                      return (
                        <tr key={k} className="border-t align-top">
                          <td className="py-1 pr-2 text-soft">{k.replace(/_/g, " ")}</td>
                          <td className="py-1 pr-2 font-mono text-xs break-all">{shown ?? "—"}</td>
                          <td className={`py-1 pr-2 ${f.confidence < 0.6 ? "font-medium text-[#C62828]" : ""}`}>{f.confidence.toFixed(2)}</td>
                          <td className="py-1 text-xs">{f.page ? `p.${f.page} · ` : ""}{k === "account_number" ? "(hidden)" : <Highlight text={f.snippet} value={f.value} />}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {doc.suspicious.length > 0 && (
                <div className="border-l-4 border-[#C62828] py-1 pl-4 text-sm">
                  <p className="font-semibold">Instructions found inside this document (ignored):</p>
                  {doc.suspicious.map((t) => <p key={t} className="font-mono">“{t}”</p>)}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Right: fields, findings, checklist, decision */}
        <div className="grid content-start gap-3">
          <Section title="Key fields: typed vs documents">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="text-left text-xs text-soft">
                  <tr><th className="py-1 pr-2 font-medium">Field</th><th className="py-1 pr-2 font-medium">Vendor typed</th><th className="py-1 font-medium">Documents (confidence)</th></tr>
                </thead>
                <tbody>
                  {compare.map((row) => (
                    <tr key={row.label} className="border-t align-top">
                      <td className="py-1 pr-2 text-soft">{row.label}</td>
                      <td className="py-1 pr-2 text-sm break-all tracking-wide">{row.label === "IFSC" ? group4(String(row.form ?? "")) || "—" : String(row.form ?? "—")}</td>
                      <td className="py-1 text-xs">
                        {row.docs.map((s) => {
                          const f = docBySlot(s.slot)?.fields[s.field];
                          if (!f?.value) return null;
                          const same = norm(f.value) === norm(row.form);
                          return (
                            <p key={s.slot + s.field} title={f.snippet ?? ""}>
                              {same ? <CircleCheck aria-hidden className="mr-1 inline size-4 text-brand" /> : <X aria-hidden className="mr-1 inline size-4 text-[#C62828]" strokeWidth={2.5} />}
                              <span className="sr-only">{same ? "matches" : "differs"}</span>
                              <span className="tracking-wide">{row.label === "IFSC" ? group4(f.value) : f.value}</span> <span className="text-soft">({SLOT_INFO[s.slot as DocumentSlot].label}, {f.confidence.toFixed(2)})</span>
                            </p>
                          );
                        })}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t align-top">
                    <td className="py-1 pr-2 text-soft">Account number</td>
                    <td className="py-1 pr-2 font-mono text-xs">
                      {account ? group4(account) : maskedAccount(data.bank?.account_last4) || "—"}
                      {data.me.role === "admin" && !account && data.bank && (
                        <button type="button" className="ml-2 underline" onClick={async () => { const r = await revealAccountAction(data.vendor.id); if (r.ok) setAccount(r.number); }}>
                          Show full (audited)
                        </button>
                      )}
                    </td>
                    <td className="py-1 text-xs">{docBySlot("cancelled_cheque")?.fields.account_number?.value ? maskedAccount(docBySlot("cancelled_cheque")!.fields.account_number.value!.replace(/\D/g, "").slice(-4)) : "—"}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {data.bankMatch?.score !== undefined && (
              <p className="text-xs text-soft">
                Name match: “{data.bankMatch.legalName?.raw}” vs “{data.bankMatch.holderName?.raw}” → normalised “{data.bankMatch.legalName?.normalized}” / “{data.bankMatch.holderName?.normalized}”, score <strong>{data.bankMatch.score?.toFixed(2)}</strong> ({data.bankMatch.band}).
              </p>
            )}
          </Section>

          <Section title={`Findings (${data.findings.filter((f) => f.severity !== "info").length})`}>
            {data.findings.length === 0 && <p className="text-sm text-soft">No findings — every check passed.</p>}
            <ul className="grid gap-2">
              {data.findings.map((f) => (
                <li key={f.id} className={cn("border-l-4 bg-white py-3 pr-3 pl-4 text-sm md:text-base", SEV_STYLE[f.severity])}>
                  <p className="flex flex-wrap items-center gap-x-2">
                    <span aria-hidden>{SEV_ICON[f.severity]}</span>
                    <strong>{SEV_WORD[f.severity]}</strong> · <span className="font-mono text-xs">{f.check_code}</span> · <span className="text-soft">{f.stage_key.replace(/_/g, " ")}</span>
                  </p>
                  <p className="mt-1">{f.internal_message}</p>
                  {(f.expected || f.actual) && (
                    <p className="mt-0.5 text-xs">Expected <span className="font-mono">{f.expected ?? "—"}</span> · actual <span className="font-mono">{f.actual ?? "—"}</span></p>
                  )}
                  {f.evidence?.snippet && <p className="mt-0.5 text-xs text-soft">Source: {f.evidence.slot}{f.evidence.page ? ` p.${f.evidence.page}` : ""} — “{f.evidence.snippet}”</p>}
                  <p className="mt-0.5 text-xs text-soft">Vendor sees: {f.vendor_message ? `“${f.vendor_message}”` : "nothing (internal)"}</p>
                </li>
              ))}
            </ul>
          </Section>

          <Section title={`Verification checklist (v${data.checklistVersion ?? "?"})`} action={<span className="text-xs text-soft">Saved on every tick</span>}>
            <ul className="grid gap-1">
              {data.checklist.map((i) => (
                <li key={i.key}>
                  <label className="flex cursor-pointer items-start gap-3 text-base">
                    <input type="checkbox" className="mt-1 size-5 accent-[#2B7000]" checked={!!ticks[i.key]?.checked} disabled={!canAct} onChange={(e) => void tick(i.key, e.target.checked)} />
                    <span>
                      {i.label}
                      {i.required ? <span className="text-[#C62828]"> *</span> : <span className="text-soft"> (optional)</span>}
                      {ticks[i.key]?.checked && <span className="block text-sm text-link">Ticked by {names[ticks[i.key].by] ?? "—"} · {ist(ticks[i.key].at)}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {tickError && <p className="flex items-center gap-2 text-sm text-[#C62828]"><CircleAlert aria-hidden className="size-4" /> {tickError}</p>}
          </Section>

          {canAct && (
            <Section title="Decision">
              <fieldset className="grid gap-1">
                <legend className="sr-only">Decision</legend>
                {(["approved", "rejected", "pending"] as const).map((d) => (
                  <label key={d} className="flex cursor-pointer items-center gap-3 text-base md:text-lg">
                    <input type="radio" className="size-5 accent-[#1C1C1C]" name="decision" checked={decision === d} onChange={() => setDecision(d)} />
                    {d === "approved" ? "Approve" : d === "rejected" ? "Reject" : "Request info from the vendor"}
                    {d === suggested && <span className="text-xs text-soft">(AI suggests)</span>}
                  </label>
                ))}
              </fieldset>
              {decision === "approved" && missing.length > 0 && <p className="flex items-start gap-2 text-sm text-[#9A5B00] md:text-base"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> Tick every required item first: {missing.map((m) => m.label).join(", ")}.</p>}
              {decision === "approved" && data.recommendation === "reject" && data.me.role !== "admin" && <p className="text-sm text-[#C62828]">Approving against a blocker needs an admin.</p>}
              {decision === "pending" && (
                <div className="grid gap-2">
                  <p className="text-sm">What must the vendor change? Only these will be editable for them.</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {REQUESTABLE.map((t) => (
                      <label key={t} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4 accent-[#2B7000]" checked={targets.has(t)} onChange={(e) => setTargets((s) => { const n = new Set(s); if (e.target.checked) n.add(t); else n.delete(t); return n; })} />
                        {targetLabel(t)}
                      </label>
                    ))}
                  </div>
                  <Label htmlFor="req-msg">Message the vendor will see (one line per item, prefixed with the item name)</Label>
                  <textarea id="req-msg" value={message} onChange={(e) => setMessage(e.target.value)} rows={2} className={textareaClass} aria-invalid={result?.field === "request" || undefined} />
                </div>
              )}
              <div className="grid gap-1">
                <Label htmlFor="reason">
                  Reason (internal){reasonNeeded ? <span className="text-[#C62828]"> * {overrides ? "— your decision differs from the AI" : "— required to reject"}</span> : " (optional)"}
                </Label>
                <textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className={textareaClass} aria-invalid={result?.field === "reason" || undefined} />
              </div>
              {data.stepUp && (
                <div className="grid gap-1">
                  <Label htmlFor="stepup">Re-enter your password to confirm</Label>
                  <Input id="stepup" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={result?.field === "password" || undefined} />
                </div>
              )}
              <div className="flex items-center gap-2">
                <Button type="button" disabled={busy || !decision || (decision === "approved" && missing.length > 0) || (data.stepUp && !password)} onClick={() => void decide()}>
                  {busy ? "Saving…" : decision === "rejected" ? "Confirm rejection" : decision === "pending" ? "Send to vendor" : "Approve"}
                </Button>
                {decision === "rejected" && <span className="text-xs text-soft">The vendor sees only: “We couldn&apos;t verify your details. Our team will contact you.”</span>}
                {decision === "approved" && data.msme?.paymentTermsDays && <span className="text-xs text-link">On approval: MSME payment terms (15 days, max 45 with agreement) are flagged for payments.</span>}
              </div>
            </Section>
          )}
          {result && (
            <p role={result.ok ? "status" : "alert"} className={cn("flex items-start gap-2 text-base", result.ok ? "text-link" : "text-[#C62828]")}>
              {result.ok ? <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0" /> : <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />} {result.text}
            </p>
          )}

          <Section title="Case actions">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy || !data.isLatest} onClick={() => void rerun(false)}>Re-run checks</Button>
              <Button type="button" variant="outline" size="sm" disabled={busy || !data.isLatest} onClick={() => void rerun(true)}>Re-run and re-read documents with AI</Button>
            </div>
            <p className="text-xs text-soft">“Re-run checks” repeats every stage on the same files, reusing what the AI already read; documents the AI couldn&apos;t read are read again (e.g. after an outage, E13).</p>
            {data.me.role === "admin" && data.isOpen && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label htmlFor="reassign">Reassign to</label>
                <select id="reassign" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)} className="h-10 rounded-xl border border-line bg-white px-3">
                  <option value="">Choose…</option>
                  {data.staff.filter((s) => s.id !== data.assignedTo).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <Button type="button" size="sm" variant="outline" disabled={!reassignTo || busy} onClick={async () => { const r = await reassignAction(data.runId, reassignTo); setResult(r.ok ? { ok: true, text: "Reassigned; the new owner has been notified." } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }}>
                  Reassign
                </Button>
              </div>
            )}
            {data.demoMode && dev && data.isOpen && (
              <div className="hv-gradient grid gap-3 rounded-2xl p-5 text-base">
                <p className="text-[#3F3F3F]"><span className="font-medium">Demo (E15)</span> – move this case along its SLA and run the 15-minute check now.</p>
                <div className="flex flex-wrap gap-2">
                  {[["55 %", 0.55], ["85 %", 0.85], ["Breach (105 %)", 1.05]].map(([label, f]) => (
                    <Button key={String(label)} type="button" size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); const r = await demoAgeAction(data.runId, Number(f)); setBusy(false); setResult(r.ok ? { ok: true, text: `SLA check ran: ${r.report.reminders} reminder, ${r.report.urgent} urgent, ${r.report.breaches} escalation, ${r.report.duplicatesSkipped} already sent.` } : { ok: false, text: r.error }); router.refresh(); }}>
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </Section>

          {data.reviews.length > 0 && (
            <Section title="Decisions on this run">
              <ul className="grid gap-1 text-sm">
                {data.reviews.map((r) => (
                  <Fragment key={r.created_at}>
                    <li>{ist(r.created_at)} · <strong>{r.decision}</strong> by {r.reviewer}{r.overrode_ai ? " (overrode the AI)" : ""}{r.reason ? ` — “${r.reason}”` : ""}</li>
                  </Fragment>
                ))}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
