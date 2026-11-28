"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { prepareFile, storagePath, uploadToStorage, ACCEPT, type PreparedFile } from "@/lib/vendor/browser-files";
import { SLOT_INFO, type DocumentSlot } from "@/lib/vendor/form";
import type { QualityThresholds } from "@/lib/vendor/image-quality";
import { fieldId } from "./fields";
import { SlotThumbnail } from "./slot-thumbnail";

export type SlotDoc = {
  fileName: string;
  pageCount: number | null;
  quality: { ok: boolean; message: string | null };
  /** e.g. "Reading your document…", "Filled 9 fields from this document". */
  note?: string | null;
  /** e.g. "This looks like a cancelled cheque, not a GST certificate." */
  warning?: string | null;
};

type Phase =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "confirm"; prepared: Extract<PreparedFile, { ok: true }>; message: string }
  | { kind: "uploading"; progress: number }
  | { kind: "verifying" }
  | { kind: "error"; message: string };

/**
 * One document slot. The file is checked in the browser first (seconds, not a "pending" email
 * later), uploaded straight to Storage, then handed to `onUploaded` for the server-side check.
 */
export function DocumentSlotCard({
  slot,
  required,
  doc,
  ownerId,
  folder,
  thresholds,
  onUploaded,
  onRemove,
  disabled,
  highlight,
  onBusy,
}: {
  slot: DocumentSlot;
  required: boolean;
  doc: SlotDoc | null;
  ownerId: string;
  folder: string;
  thresholds: QualityThresholds;
  onUploaded: (path: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onRemove?: () => Promise<void>;
  disabled?: boolean;
  highlight?: boolean;
  onBusy?: (busy: boolean) => void;
}) {
  const info = SLOT_INFO[slot];
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const busy = phase.kind === "checking" || phase.kind === "uploading" || phase.kind === "verifying";
  useEffect(() => {
    onBusy?.(busy);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  async function upload(p: Extract<PreparedFile, { ok: true }>) {
    setPhase({ kind: "uploading", progress: 0 });
    try {
      const path = storagePath(ownerId, folder, slot, p.name);
      await uploadToStorage(path, p.blob, p.contentType, (progress) => setPhase({ kind: "uploading", progress }));
      setPhase({ kind: "verifying" });
      const r = await onUploaded(path);
      setPhase(r.ok ? { kind: "idle" } : { kind: "error", message: r.error });
    } catch (e) {
      setPhase({ kind: "error", message: e instanceof Error ? e.message : "Upload failed. Please try again." });
    }
  }

  async function onFile(file: File | undefined) {
    if (!file || disabled) return;
    setPhase({ kind: "checking" });
    const p = await prepareFile(file, thresholds);
    if (!p.ok) return setPhase({ kind: "error", message: p.error });
    if (p.quality && !p.quality.ok) return setPhase({ kind: "confirm", prepared: p, message: p.quality.message ?? "This photo may be hard to read — retake it?" });
    await upload(p);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void onFile(e.dataTransfer.files?.[0]);
  };

  return (
    <section
      id={fieldId(`doc:${slot}`)}
      tabIndex={-1}
      aria-labelledby={`${fieldId(`doc:${slot}`)}-h`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`grid gap-3 rounded-lg border p-3 ${over ? "border-primary bg-primary/5" : ""} ${highlight ? "ring-2 ring-amber-500" : ""}`}
    >
      <div className="flex gap-3">
        <SlotThumbnail slot={slot} />
        <div className="grid gap-0.5">
          <h3 id={`${fieldId(`doc:${slot}`)}-h`} className="font-medium">
            {info.label}
            {required ? <span aria-hidden className="text-destructive"> *</span> : null}
          </h3>
          <p className="text-sm text-muted-foreground">Must show: {info.mustShow}</p>
          {info.example && <p className="text-xs text-muted-foreground">{info.example}</p>}
        </div>
      </div>

      {doc && phase.kind === "idle" && (
        <div className="grid gap-1 rounded-md bg-muted/50 p-2 text-sm">
          <p>
            <span aria-hidden>📄 </span>
            <span className="font-medium break-all">{doc.fileName}</span>
            {doc.pageCount ? <span className="text-muted-foreground"> · {doc.pageCount} page{doc.pageCount === 1 ? "" : "s"}</span> : null}
            {doc.quality.ok && !doc.warning ? <span className="text-emerald-700 dark:text-emerald-400"> · ✔ looks clear</span> : null}
          </p>
          {!doc.quality.ok && doc.quality.message && <p className="text-amber-700 dark:text-amber-400">▲ {doc.quality.message}</p>}
          {doc.quality.ok && doc.quality.message && <p className="text-muted-foreground">{doc.quality.message}</p>}
          {doc.warning && <p className="text-amber-700 dark:text-amber-400">▲ {doc.warning}</p>}
          {doc.note && <p className="text-muted-foreground" aria-live="polite">{doc.note}</p>}
        </div>
      )}

      <div aria-live="polite" className="text-sm">
        {phase.kind === "checking" && <p className="text-muted-foreground">Checking the file…</p>}
        {phase.kind === "uploading" && (
          <div className="grid gap-1">
            <p className="text-muted-foreground">Uploading… {Math.round(phase.progress * 100)}%</p>
            <div className="h-1.5 overflow-hidden rounded bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(phase.progress * 100)} aria-label={`Uploading ${info.label}`}>
              <div className="h-full bg-primary transition-[width]" style={{ width: `${phase.progress * 100}%` }} />
            </div>
          </div>
        )}
        {phase.kind === "verifying" && <p className="text-muted-foreground">Checking the upload…</p>}
        {phase.kind === "error" && <p className="text-destructive">✖ {phase.message}</p>}
        {phase.kind === "confirm" && (
          <div className="grid gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 p-2">
            <p>▲ {phase.message}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={() => { setPhase({ kind: "idle" }); camRef.current?.click(); }}>Retake photo</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => { setPhase({ kind: "idle" }); fileRef.current?.click(); }}>Choose another file</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => void upload(phase.prepared)}>Use this photo anyway</Button>
            </div>
          </div>
        )}
      </div>

      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
          <Button type="button" variant={doc ? "outline" : "default"} size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {doc ? "Replace file" : "Choose file"}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => camRef.current?.click()} className="sm:hidden">
            Take photo
          </Button>
          {doc && onRemove && (
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void onRemove()}>
              Remove
            </Button>
          )}
          <span className="hidden text-xs text-muted-foreground sm:inline">or drag a file here · PDF, JPG, PNG or HEIC, up to 10 MB</span>
        </div>
      )}
    </section>
  );
}
