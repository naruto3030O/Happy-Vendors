"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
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

const SEV_STYLE: Record<string, string> = {
  blocker: "border-destructive/60 bg-destructive/10",
  review: "border-sky-600/50 bg-sky-500/10",
  fixable: "border-amber-600/50 bg-amber-500/10",
  info: "border-border",
};
const SEV_ICON: Record<string, string> = { blocker: "⛔", review: "◆", fixable: "▲", info: "ℹ" };
const REC_TEXT: Record<string, string> = {
  approve: "AI recommends APPROVE",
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
    <section className="grid gap-2 rounded-lg border p-3" aria-label={title}>
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">{title}</h2>
        <div className="ml-auto">{action}</div>
      </div>
      {children}
    </section>
  );
}

function Highlight({ text, value }: { text: string | null; value: string | null }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  if (!value) return <>{text}</>;
  const i = text.toLowerCase().indexOf(value.toLowerCase());
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded bg-yellow-200 px-0.5 dark:bg-yellow-700">{text.slice(i, i + value.length)}</mark>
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
        <p role="status" className="rounded-md border border-sky-600/50 bg-sky-500/10 p-2 text-sm">
          👁 {others.join(", ")} {others.length === 1 ? "is" : "are"} also reviewing this case right now.
        </p>
      )}
      {!data.isOpen && (
        <p role="status" className="rounded-md border p-2 text-sm text-muted-foreground">
          This case is not open for a decision (vendor status: {data.vendor.status.replace("_", " ")}{data.isLatest ? "" : "; the vendor has a newer submission"}).
        </p>
      )}
      {data.ownsVendor && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm">You submitted or invited this vendor, so someone else must review and approve it (separation of duties).</p>}
      {injection && (
        <p role="alert" className="rounded-md border-2 border-destructive bg-destructive/10 p-2 text-sm font-medium">
          ⛔ A document contains text that tries to instruct the system (prompt injection). It had no effect on the checks — decide on the evidence only.
        </p>
      )}
      {data.flags.length > 0 && (
        <div role="alert" className="rounded-md border-2 border-amber-600 bg-amber-50 p-2 text-sm text-amber-950">
          <p className="font-semibold">⚑ Risk flags on this vendor</p>
          <ul className="list-disc pl-5">
            {data.flags.map((f) => <li key={f.id}><span className="font-mono text-xs">{f.code}</span> — {f.note}</li>)}
          </ul>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Section title={`Priority ${data.priority.score}/100 — why`}>
          <ul className="grid gap-0.5 text-sm">
            {data.priority.reasons.map((r) => (
              <li key={r.signal}><span className="tabular-nums">+{r.points}</span> {r.signal} <span className="text-muted-foreground">— {r.detail}</span></li>
            ))}
            {!data.priority.reasons.length && <li className="text-muted-foreground">No priority signals.</li>}
          </ul>
          <p className="text-xs text-muted-foreground">Priority changes the queue order only — this case gets exactly the same checks.</p>
        </Section>
        <Section title={data.invite ? "Business need (invite)" : "Business need"}>
          {data.invite ? (
            <div className="grid gap-1 text-sm">
              <p>Requested by <strong>{data.invite.requester}</strong> for <strong>{data.invite.category}</strong>, needed by <strong>{data.invite.neededBy}</strong>.</p>
              <p className="text-muted-foreground">“{data.invite.reason}”</p>
              {data.invite.urgent && <p className="text-amber-700 dark:text-amber-400">Urgent: “{data.invite.urgent}”</p>}
              <p className="text-xs text-muted-foreground">Expected yearly spend ₹{data.invite.spend.toLocaleString("en-IN")} ({data.invite.spendStatus.replace("_", " ")}). The requester can&apos;t review or approve this vendor.</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Self-signup — no employee invite, so no business-need priority.</p>
          )}
        </Section>
      </div>
      {data.msme && (
        <div className={`rounded-md border p-3 text-sm ${data.msme.paymentTermsDays ? "border-sky-600/50 bg-sky-500/10" : ""}`}>
          <p className="font-semibold">
            MSME (Udyam): {data.msme.verified ? `verified ${data.msme.class}${data.msme.activity ? ` · ${data.msme.activity}` : ""}` : "not verified"}
            {data.msme.number ? <span className="font-mono font-normal"> · {data.msme.number}</span> : null}
            {data.msme.claimed && data.msme.claimed !== data.msme.class ? <span className="font-normal"> · vendor claimed {data.msme.claimed}</span> : null}
          </p>
          {data.msme.paymentTermsDays && (
            <p className="mt-1">
              ⚖ <strong>MSME payment terms apply:</strong> pay within 15 days, or up to 45 days with a written agreement (MSMED Act s.15; Income-tax deduction rule). Stored on the vendor for the ERP push. Informational, not legal advice.
            </p>
          )}
        </div>
      )}
      <div className={`rounded-md border p-3 text-sm ${data.recommendation === "reject" ? "border-destructive/60 bg-destructive/10" : data.recommendation === "approve" ? "border-emerald-600/50 bg-emerald-500/10" : "border-sky-600/50 bg-sky-500/10"}`}>
        <p className="font-semibold">{REC_TEXT[data.recommendation ?? ""] ?? "No recommendation recorded."}</p>
        {data.reasons.length > 0 && <ul className="mt-1 list-disc pl-5">{data.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ── Left: documents */}
        <div className="grid content-start gap-3 lg:sticky lg:top-4">
          <div role="tablist" aria-label="Documents" className="flex flex-wrap gap-2">
            {data.documents.map((d) => (
              <button key={d.id} role="tab" aria-selected={d.slot === docTab} onClick={() => setDocTab(d.slot)} className={`rounded-full border px-3 py-1 text-sm ${d.slot === docTab ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                {SLOT_INFO[d.slot as DocumentSlot]?.label ?? d.slot}
                {d.detectedType && d.detectedType !== d.slot ? " ⚠" : ""}
              </button>
            ))}
            {!data.documents.length && <p className="text-sm text-muted-foreground">No documents were uploaded.</p>}
          </div>
          {doc && (
            <div role="tabpanel" className="grid gap-2">
              {doc.url ? (
                doc.mime === "application/pdf" ? (
                  <iframe src={doc.url} title={`${doc.slot} document`} className="h-[520px] w-full rounded-md border" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={doc.url} alt={`Uploaded ${doc.slot}`} className="max-h-[520px] w-full rounded-md border object-contain" />
                )
              ) : (
                <p className="text-sm text-muted-foreground">Preview unavailable.</p>
              )}
              <p className="text-xs text-muted-foreground">
                Read as: <strong>{doc.detectedType ?? "not read"}</strong>
                {doc.detectedType && doc.detectedType !== doc.slot ? <span className="text-destructive"> (uploaded as {doc.slot})</span> : null}
                {doc.pages ? ` · ${doc.pages} page(s)` : ""}
                {doc.blurScore !== null ? ` · blur score ${doc.blurScore}` : ""} · link valid 5 minutes
              </p>
              {Object.keys(doc.fields).length > 0 && (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr><th className="py-1 pr-2 font-medium">Field</th><th className="py-1 pr-2 font-medium">Value read</th><th className="py-1 pr-2 font-medium">Conf.</th><th className="py-1 font-medium">Source (page · snippet)</th></tr>
                  </thead>
                  <tbody>
                    {Object.entries(doc.fields).map(([k, f]) => {
                      const shown = k === "account_number" && f.value ? `•••• ${f.value.replace(/\D/g, "").slice(-4)}` : f.value;
                      return (
                        <tr key={k} className="border-t align-top">
                          <td className="py-1 pr-2 text-muted-foreground">{k.replace(/_/g, " ")}</td>
                          <td className="py-1 pr-2 font-mono text-xs break-all">{shown ?? "—"}</td>
                          <td className={`py-1 pr-2 ${f.confidence < 0.6 ? "font-medium text-destructive" : ""}`}>{f.confidence.toFixed(2)}</td>
                          <td className="py-1 text-xs">{f.page ? `p.${f.page} · ` : ""}{k === "account_number" ? "(hidden)" : <Highlight text={f.snippet} value={f.value} />}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {doc.suspicious.length > 0 && (
                <div className="rounded-md border border-destructive/60 bg-destructive/10 p-2 text-xs">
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
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th className="py-1 pr-2 font-medium">Field</th><th className="py-1 pr-2 font-medium">Vendor typed</th><th className="py-1 font-medium">Documents (confidence)</th></tr>
                </thead>
                <tbody>
                  {compare.map((row) => (
                    <tr key={row.label} className="border-t align-top">
                      <td className="py-1 pr-2 text-muted-foreground">{row.label}</td>
                      <td className="py-1 pr-2 font-mono text-xs break-all">{String(row.form ?? "—")}</td>
                      <td className="py-1 text-xs">
                        {row.docs.map((s) => {
                          const f = docBySlot(s.slot)?.fields[s.field];
                          if (!f?.value) return null;
                          const same = norm(f.value) === norm(row.form);
                          return (
                            <p key={s.slot + s.field} title={f.snippet ?? ""}>
                              <span aria-hidden>{same ? "✔" : "✖"}</span> <span className="sr-only">{same ? "matches" : "differs"}</span>
                              <span className="font-mono">{f.value}</span> <span className="text-muted-foreground">({SLOT_INFO[s.slot as DocumentSlot].label}, {f.confidence.toFixed(2)})</span>
                            </p>
                          );
                        })}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t align-top">
                    <td className="py-1 pr-2 text-muted-foreground">Account number</td>
                    <td className="py-1 pr-2 font-mono text-xs">
                      {account ?? (data.bank?.account_last4 ? `•••• ${data.bank.account_last4}` : "—")}
                      {data.me.role === "admin" && !account && data.bank && (
                        <button type="button" className="ml-2 underline" onClick={async () => { const r = await revealAccountAction(data.vendor.id); if (r.ok) setAccount(r.number); }}>
                          Show full (audited)
                        </button>
                      )}
                    </td>
                    <td className="py-1 text-xs font-mono">{docBySlot("cancelled_cheque")?.fields.account_number?.value ? `•••• ${docBySlot("cancelled_cheque")!.fields.account_number.value!.replace(/\D/g, "").slice(-4)}` : "—"}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {data.bankMatch?.score !== undefined && (
              <p className="text-xs text-muted-foreground">
                Name match: “{data.bankMatch.legalName?.raw}” vs “{data.bankMatch.holderName?.raw}” → normalised “{data.bankMatch.legalName?.normalized}” / “{data.bankMatch.holderName?.normalized}”, score <strong>{data.bankMatch.score?.toFixed(2)}</strong> ({data.bankMatch.band}).
              </p>
            )}
          </Section>

          <Section title={`Findings (${data.findings.filter((f) => f.severity !== "info").length})`}>
            {data.findings.length === 0 && <p className="text-sm text-muted-foreground">No findings — every check passed.</p>}
            <ul className="grid gap-2">
              {data.findings.map((f) => (
                <li key={f.id} className={`rounded-md border p-2 text-sm ${SEV_STYLE[f.severity]}`}>
                  <p>
                    <span aria-hidden>{SEV_ICON[f.severity]} </span>
                    <strong className="uppercase">{f.severity}</strong> · <span className="font-mono text-xs">{f.check_code}</span> · {f.stage_key}
                  </p>
                  <p className="mt-0.5">{f.internal_message}</p>
                  {(f.expected || f.actual) && (
                    <p className="mt-0.5 text-xs">Expected <span className="font-mono">{f.expected ?? "—"}</span> · actual <span className="font-mono">{f.actual ?? "—"}</span></p>
                  )}
                  {f.evidence?.snippet && <p className="mt-0.5 text-xs text-muted-foreground">Source: {f.evidence.slot}{f.evidence.page ? ` p.${f.evidence.page}` : ""} — “{f.evidence.snippet}”</p>}
                  <p className="mt-0.5 text-xs text-muted-foreground">Vendor sees: {f.vendor_message ? `“${f.vendor_message}”` : "nothing (internal)"}</p>
                </li>
              ))}
            </ul>
          </Section>

          <Section title={`Verification checklist (v${data.checklistVersion ?? "?"})`} action={<span className="text-xs text-muted-foreground">Saved on every tick</span>}>
            <ul className="grid gap-1">
              {data.checklist.map((i) => (
                <li key={i.key}>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={!!ticks[i.key]?.checked} disabled={!canAct} onChange={(e) => void tick(i.key, e.target.checked)} />
                    <span>
                      {i.label}
                      {i.required ? <span className="text-destructive"> *</span> : <span className="text-muted-foreground"> (optional)</span>}
                      {ticks[i.key]?.checked && <span className="block text-xs text-muted-foreground">✔ {names[ticks[i.key].by] ?? "—"} · {ist(ticks[i.key].at)}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {tickError && <p className="text-sm text-destructive">✖ {tickError}</p>}
          </Section>

          {canAct && (
            <Section title="Decision">
              <fieldset className="grid gap-1">
                <legend className="sr-only">Decision</legend>
                {(["approved", "rejected", "pending"] as const).map((d) => (
                  <label key={d} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="decision" checked={decision === d} onChange={() => setDecision(d)} />
                    {d === "approved" ? "Approve" : d === "rejected" ? "Reject" : "Request info from the vendor"}
                    {d === suggested && <span className="text-xs text-muted-foreground">(AI suggests)</span>}
                  </label>
                ))}
              </fieldset>
              {decision === "approved" && missing.length > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">▲ Tick every required item first: {missing.map((m) => m.label).join(", ")}.</p>}
              {decision === "approved" && data.recommendation === "reject" && data.me.role !== "admin" && <p className="text-sm text-destructive">Approving against a blocker needs an admin.</p>}
              {decision === "pending" && (
                <div className="grid gap-2">
                  <p className="text-sm">What must the vendor change? Only these will be editable for them.</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {REQUESTABLE.map((t) => (
                      <label key={t} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={targets.has(t)} onChange={(e) => setTargets((s) => { const n = new Set(s); if (e.target.checked) n.add(t); else n.delete(t); return n; })} />
                        {targetLabel(t)}
                      </label>
                    ))}
                  </div>
                  <Label htmlFor="req-msg">Message the vendor will see (one line per item, prefixed with the item name)</Label>
                  <textarea id="req-msg" value={message} onChange={(e) => setMessage(e.target.value)} rows={2} className="rounded-md border bg-transparent p-2 text-sm" aria-invalid={result?.field === "request" || undefined} />
                </div>
              )}
              <div className="grid gap-1">
                <Label htmlFor="reason">
                  Reason (internal){reasonNeeded ? <span className="text-destructive"> * {overrides ? "— your decision differs from the AI" : "— required to reject"}</span> : " (optional)"}
                </Label>
                <textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="rounded-md border bg-transparent p-2 text-sm" aria-invalid={result?.field === "reason" || undefined} />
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
                {decision === "rejected" && <span className="text-xs text-muted-foreground">The vendor sees only: “We couldn&apos;t verify your details. Our team will contact you.”</span>}
                {decision === "approved" && data.msme?.paymentTermsDays && <span className="text-xs text-sky-700 dark:text-sky-400">On approval: MSME payment terms (15 days, max 45 with agreement) are flagged for payments.</span>}
              </div>
            </Section>
          )}
          {result && <p role={result.ok ? "status" : "alert"} className={`text-sm ${result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}>{result.ok ? "✔" : "✖"} {result.text}</p>}

          <Section title="Case actions">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy || !data.isLatest} onClick={() => void rerun(false)}>Re-run checks</Button>
              <Button type="button" variant="outline" size="sm" disabled={busy || !data.isLatest} onClick={() => void rerun(true)}>Re-run and re-read documents with AI</Button>
            </div>
            <p className="text-xs text-muted-foreground">“Re-run checks” repeats every stage on the same files, reusing what the AI already read; documents the AI couldn&apos;t read are read again (e.g. after an outage, E13).</p>
            {data.me.role === "admin" && data.isOpen && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label htmlFor="reassign">Reassign to</label>
                <select id="reassign" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)} className="h-8 rounded-md border bg-transparent px-2">
                  <option value="">Choose…</option>
                  {data.staff.filter((s) => s.id !== data.assignedTo).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <Button type="button" size="sm" variant="outline" disabled={!reassignTo || busy} onClick={async () => { const r = await reassignAction(data.runId, reassignTo); setResult(r.ok ? { ok: true, text: "Reassigned; the new owner has been notified." } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }}>
                  Reassign
                </Button>
              </div>
            )}
            {data.demoMode && data.isOpen && (
              <div className="grid gap-1 rounded-md border border-dashed border-amber-600/60 bg-amber-500/5 p-2 text-sm">
                <p><strong>Demo (E15):</strong> move this case along its SLA and run the 15-minute check now.</p>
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
