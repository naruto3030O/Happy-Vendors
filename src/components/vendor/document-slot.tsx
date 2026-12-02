"use client";

import { Check, LoaderCircle, TriangleAlert, Upload } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { prepareFile, storagePath, uploadToStorage, ACCEPT, type PreparedFile } from "@/lib/vendor/browser-files";
import { SLOT_INFO, type DocumentSlot } from "@/lib/vendor/form";
import type { QualityThresholds } from "@/lib/vendor/image-quality";
import { FileTypeIcon, SLOT_CARD, SlotIcon } from "@/components/hv/brand";
import { btn } from "@/components/hv/ui";
import { cn } from "@/lib/utils";
import { ErrorText, fieldId, WarnText } from "./fields";

export type SlotDoc = {
  fileName: string;
  pageCount: number | null;
  quality: { ok: boolean; message: string | null };
  /** e.g. "Filled 9 details from this document — please check them." */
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
 * One document card. The file is checked in the browser first (blur, darkness, size, type — seconds,
 * not a "pending" email later), uploaded straight to Storage, then handed to `onUploaded` for the
 * server-side check. A blurry photo is never blocked: "Retake" or "Use this photo anyway".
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
  reading,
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
  /** The AI is reading this document right now. */
  reading?: boolean;
}) {
  const card = SLOT_CARD[slot];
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
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      setPhase({ kind: "error", message: offline ? "You're offline. Check your connection and choose the file again." : e instanceof Error ? e.message : "Upload failed. Please try again." });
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

  const hasProblem = !!doc && (!!doc.warning || !doc.quality.ok);
  const showDoc = doc && phase.kind === "idle";
  const pick = () => fileRef.current?.click();

  return (
    <section
      id={fieldId(`doc:${slot}`)}
      tabIndex={-1}
      aria-labelledby={`${fieldId(`doc:${slot}`)}-h`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        "relative grid min-h-[21.25rem] content-start rounded-[1.75rem] border border-dashed bg-lilac px-5 py-6 outline-none md:min-h-[23.75rem] md:rounded-[2.25rem] md:px-6",
        over ? "border-brand bg-mint" : "border-[#E9DDF7]",
        highlight && "border-2 border-[#C62828]",
      )}
    >
      <div className="flex items-center gap-5 md:gap-7">
        <SlotIcon slot={slot} />
        <div className="min-w-0">
          <h3 id={`${fieldId(`doc:${slot}`)}-h`} className="text-xl font-medium text-ink md:text-[1.75rem]">
            {card.title}
            {required ? (
              <span className="text-[#E53935]">
                <span aria-hidden> *</span>
                <span className="sr-only"> (required)</span>
              </span>
            ) : null}
          </h3>
          <p className="text-sm text-ink md:text-lg">{card.sub}</p>
        </div>
        {showDoc && !reading && (
          <span className={cn("ml-auto grid size-11 shrink-0 place-items-center rounded-full text-white md:size-[3.375rem]", hasProblem ? "bg-[#E08A00]" : "bg-brand")} aria-hidden>
            {hasProblem ? <TriangleAlert className="size-6" strokeWidth={2} /> : <Check className="size-7" strokeWidth={2.5} />}
          </span>
        )}
      </div>

      <div className="mt-8 grid justify-items-center gap-3 text-center" aria-live="polite">
        {showDoc && (
          <>
            <p className="flex max-w-full items-center gap-2 text-base text-ink md:text-xl">
              <FileTypeIcon name={doc.fileName} />
              <span className="min-w-0 truncate">{doc.fileName}</span>
            </p>
            {reading ? (
              <p className="inline-flex items-center gap-2 text-base text-ink md:text-lg">
                <LoaderCircle aria-hidden className="size-5 motion-safe:animate-spin" /> Reading your document…
              </p>
            ) : (
              <p className="text-base text-ink md:text-lg">{doc.pageCount && doc.pageCount > 1 ? `Uploaded Successfully · ${doc.pageCount} pages` : "Uploaded Successfully"}</p>
            )}
            <div className="grid max-w-[27.5rem] gap-1 text-sm md:text-base">
              {!doc.quality.ok && doc.quality.message && <WarnText>{doc.quality.message} You can still submit it, or upload a clearer one.</WarnText>}
              {doc.warning && <WarnText>{doc.warning}</WarnText>}
              {!reading && doc.note && <p className="text-soft">{doc.note}</p>}
            </div>
            {!disabled && (
              <div className="mt-1 flex flex-wrap items-center justify-center gap-4">
                <button type="button" onClick={pick} className={btn("soft", "md", "px-9 text-lg font-semibold")}>Re-upload</button>
                {onRemove && (
                  <button type="button" onClick={() => void onRemove()} className="text-base text-soft underline underline-offset-4 hover:text-ink">
                    Remove<span className="sr-only"> {card.title}</span>
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {!doc && phase.kind === "idle" && !disabled && <EmptyState onPick={pick} onCamera={() => camRef.current?.click()} />}

        {phase.kind === "checking" && <p className="inline-flex items-center gap-2 py-10 text-base text-ink md:text-lg"><LoaderCircle aria-hidden className="size-5 motion-safe:animate-spin" /> Checking the file…</p>}
        {phase.kind === "verifying" && <p className="inline-flex items-center gap-2 py-10 text-base text-ink md:text-lg"><LoaderCircle aria-hidden className="size-5 motion-safe:animate-spin" /> Checking the upload…</p>}
        {phase.kind === "uploading" && (
          <div className="grid w-full max-w-[26.25rem] gap-3 py-8">
            <p className="text-base text-ink md:text-lg">Uploading… {Math.round(phase.progress * 100)}%</p>
            <div className="h-2.5 overflow-hidden rounded-full bg-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(phase.progress * 100)} aria-label={`Uploading ${card.title}`}>
              <div className="hv-progress h-full rounded-full transition-[width]" style={{ width: `${Math.max(3, phase.progress * 100)}%` }} />
            </div>
          </div>
        )}
        {phase.kind === "confirm" && (
          <div className="grid max-w-[28.75rem] justify-items-center gap-4 py-4">
            <WarnText>{phase.message}</WarnText>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" className={btn("dark", "sm")} onClick={() => { setPhase({ kind: "idle" }); camRef.current?.click(); }}>Retake photo</button>
              <button type="button" className={btn("soft", "sm")} onClick={() => { setPhase({ kind: "idle" }); pick(); }}>Choose another file</button>
            </div>
            <button type="button" className="text-base font-medium text-link underline underline-offset-4" onClick={() => void upload(phase.prepared)}>Use this photo anyway</button>
          </div>
        )}
        {phase.kind === "error" && (
          <div className="grid max-w-[28.75rem] justify-items-center gap-4 py-6">
            <ErrorText>{phase.message}</ErrorText>
            <button type="button" className={btn("soft", "md", "px-9 text-lg font-semibold")} onClick={() => { setPhase({ kind: "idle" }); pick(); }}>Choose file</button>
          </div>
        )}
      </div>

      <input ref={fileRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={camRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
      <p className="sr-only">Must show: {SLOT_INFO[slot].mustShow}</p>
    </section>
  );
}

function EmptyState({ onPick, onCamera }: { onPick: () => void; onCamera: () => void }) {
  return (
    <>
      <Upload aria-hidden className="size-14 text-[#8A8A8A] md:size-16" strokeWidth={1.25} />
      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" onClick={onPick} className={btn("soft", "md", "px-9 text-lg font-semibold")}>Choose file</button>
        <button type="button" onClick={onCamera} className={btn("soft", "md", "px-7 text-lg font-semibold sm:hidden")}>Take photo</button>
      </div>
      <p className="hidden text-base text-ink sm:block md:text-lg">Or drop the file here</p>
      <p className="mt-2 text-base font-medium text-ink md:text-lg">PDF, JPG or a clear phone photo. Up to 10 MB each.</p>
    </>
  );
}
