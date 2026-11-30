"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { diffJson, type Change } from "@/lib/config/versions";
import { CHECK_LABEL, SEVERITY_LABEL, slotLabel } from "@/lib/labels";
import { DevOnly } from "@/components/hv/dev-mode";

/** "severity.BANK_NAME_FAIL" → "What fails do › Bank account isn’t in the company’s name" (plain words; the path itself in Dev Mode). */
const SECTION: Record<string, string> = { severity: "When a check fails", name_match: "Name matching", quality: "Photo quality", ai: "AI confidence", required_documents: "Required documents", required_fields: "Required details", pending: "Pending applications", priority_weights: "Priority score", invites: "Vendor invites", session_policy: "Security", sla_hours: "Review deadlines", autonomy_level: "Autonomy", demo_mode: "Demo mode" };
const words = (seg: string) => CHECK_LABEL[seg] ?? SECTION[seg] ?? (/^[a-z_]+$/.test(seg) && seg.includes("_") ? slotLabel(seg) : seg.replace(/_/g, " "));
const pathWords = (path: string) => path.split(".").map(words).join(" › ");
const value = (v: unknown) => (typeof v === "string" && SEVERITY_LABEL[v] ? SEVERITY_LABEL[v] : v);

const show = (v: unknown) => (v === null || v === undefined ? "—" : typeof v === "string" ? v : JSON.stringify(v));

export function ChangeList({ changes }: { changes: Change[] }) {
  if (!changes.length) return <p className="text-base text-soft">No changes.</p>;
  return (
    <ul className="grid gap-2 text-base">
      {changes.map((c) => (
        <li key={c.path} className="break-words">
          <span className="font-medium">{pathWords(c.path)}</span>: <del className="text-[#C62828]">{show(value(c.before))}</del> → <ins className="text-link no-underline">{show(value(c.after))}</ins>
          <DevOnly><span className="block text-sm text-soft">{c.path}</span></DevOnly>
        </li>
      ))}
    </ul>
  );
}

/**
 * Section 16: "Admin config changes show 'This affects new runs only' and a diff before saving".
 * Step 1 "Review changes" shows the diff; step 2 saves it as a new version.
 */
export function VersionedSave({
  before,
  after,
  nextVersion,
  note,
  save,
  invalid,
}: {
  before: unknown;
  after: unknown;
  nextVersion: number;
  note: string;
  save: (after: unknown) => Promise<{ ok: true; version: number } | { ok: false; error: string }>;
  invalid?: string | null;
}) {
  const router = useRouter();
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const changes = diffJson(before, after);
  return (
    <div className="grid gap-2 rounded-lg border p-3">
      {invalid && <p className="text-sm text-[#C62828]">✖ {invalid}</p>}
      {!reviewing ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={!changes.length || !!invalid} onClick={() => { setReviewing(true); setMsg(null); }}>
            Review {changes.length || ""} change{changes.length === 1 ? "" : "s"}
          </Button>
          <span className="text-sm text-muted-foreground">{changes.length ? "Nothing is saved until you confirm." : "Edit something to save a new version."}</span>
        </div>
      ) : (
        <>
          <p className="text-sm font-medium">Changes in version {nextVersion}:</p>
          <ChangeList changes={changes} />
          <p className="text-sm text-[#9A5B00]">▲ {note}</p>
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const r = await save(after);
                setBusy(false);
                if (r.ok) {
                  setReviewing(false);
                  setMsg({ ok: true, text: `Saved as version ${r.version}.` });
                  router.refresh();
                } else setMsg({ ok: false, text: r.error });
              }}
            >
              {busy ? "Saving…" : `Save as version ${nextVersion}`}
            </Button>
            <Button type="button" variant="outline" onClick={() => setReviewing(false)}>Keep editing</Button>
          </div>
        </>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-link" : "text-[#C62828]"}`}>{msg.ok ? "✔" : "✖"} {msg.text}</p>}
    </div>
  );
}

export type VersionEntry = { version: number; createdAt: string; by: string; active?: boolean; data: unknown };

/** History: each version with its diff against the one before it, and "Restore" (= save as a new version). */
export function VersionHistory({ versions, restore }: { versions: VersionEntry[]; restore: (version: number) => Promise<{ ok: true; version: number } | { ok: false; error: string }> }) {
  const router = useRouter();
  const [open, setOpen] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const ist = (iso: string) => `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST`;
  return (
    <div className="grid gap-2">
      {msg && <p role="status" className="text-sm">{msg}</p>}
      <ul className="grid gap-1 text-sm">
        {versions.map((v, i) => (
          <li key={v.version} className="rounded-md border p-2">
            <div className="flex flex-wrap items-center gap-2">
              <strong>v{v.version}</strong>
              {v.active && <span className="rounded bg-brand px-1.5 text-xs text-white">active</span>}
              <span className="text-muted-foreground">{ist(v.createdAt)} · {v.by}</span>
              <button type="button" className="ml-auto underline" onClick={() => setOpen(open === v.version ? null : v.version)}>
                {open === v.version ? "Hide changes" : i < versions.length - 1 ? `Changes from v${versions[i + 1].version}` : "Contents"}
              </button>
              {!v.active && i !== 0 && (
                <button
                  type="button"
                  className="font-medium text-link underline underline-offset-4"
                  onClick={async () => {
                    if (!confirm(`Restore v${v.version}? It is saved as a new version; earlier runs keep the version they used.`)) return;
                    const r = await restore(v.version);
                    setMsg(r.ok ? `Restored v${v.version} as v${r.version}.` : `✖ ${r.error}`);
                    router.refresh();
                  }}
                >
                  Restore
                </button>
              )}
            </div>
            {open === v.version && (
              <div className="mt-2">
                {i < versions.length - 1 ? <ChangeList changes={diffJson(versions[i + 1].data, v.data)} /> : <pre className="max-h-64 overflow-auto text-xs">{JSON.stringify(v.data, null, 2)}</pre>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
