/**
 * Server-side check of a file the vendor's browser uploaded straight to Storage (Assumption 24:
 * Vercel caps request bodies at ~4.5 MB, so files never pass through our server action).
 *
 * The browser has already done a quick quality check; this is the authoritative one:
 *  - the object is inside the vendor's own folder (<owner id>/…), as Storage RLS also enforces,
 *  - real file type by magic bytes (not the extension), ≤ 10 MB,
 *  - password-protected PDFs are refused with the Section 16 wording,
 *  - HEIC photos are converted to JPEG (sharp can't read HEIC; the pipeline then sees a JPEG),
 *  - photos get the same blur / darkness / size check as the pipeline (a warning, never a block:
 *    the vendor may keep it — e.g. E5's blurry cheque must still be submittable).
 */
import convertHeic from "heic-convert";
import { inspectImage, inspectPdf, isEncryptedPdf, sha256Hex, sniffMime } from "@/lib/pipeline/files";
import { BUCKET } from "@/lib/pipeline/stages/util";
import type { Db, Rules } from "@/lib/pipeline/types";
import { judgeQuality, qualityMessage } from "./image-quality";

export type CheckedUpload = {
  path: string;
  mimeType: "application/pdf" | "image/jpeg" | "image/png";
  sizeBytes: number;
  sha256: string;
  pageCount: number;
  hasTextLayer: boolean | null;
  convertedFromHeic: boolean;
  quality: { ok: boolean; message: string | null; blurScore: number | null };
};

export class UploadRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRejected";
  }
}

export const MESSAGES = {
  type: "Please upload a PDF, JPG, PNG or HEIC file.",
  size: (mb: number) => `This file is larger than ${mb} MB. Please upload a smaller copy (a photo or a compressed PDF).`,
  encrypted: "This PDF is password-protected. Please upload an unlocked copy.",
  missing: "We couldn't find the uploaded file. Please try uploading it again.",
  unreadable: "We couldn't open this file. Please upload it again or try a different copy.",
} as const;

/** The object must live in the signed-in vendor's own folder; no "..", no other owner's files. */
export function assertOwnPath(ownerId: string, path: string, folder?: string) {
  const prefix = folder ? `${ownerId}/${folder}/` : `${ownerId}/`;
  if (!path.startsWith(prefix) || path.includes("..") || path.includes("//") || path.length > 300) {
    throw new UploadRejected("That file can't be used.");
  }
}

export function displayName(path: string): string {
  const base = path.split("/").pop() ?? path;
  // <slot>-<random>-<original name>
  const m = base.match(/^[a-z_]+-[a-z0-9]{6,}-(.+)$/);
  return m ? m[1] : base;
}

export async function checkUploadedObject(db: Db, ownerId: string, path: string, rules: Rules, folder?: string): Promise<CheckedUpload> {
  assertOwnPath(ownerId, path, folder);
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) throw new UploadRejected(MESSAGES.missing);
  let bytes = new Uint8Array(await data.arrayBuffer());
  const maxMb = rules.limits.max_file_mb;
  const remove = () => db.storage.from(BUCKET).remove([path]);

  if (bytes.length > maxMb * 1024 * 1024) {
    await remove();
    throw new UploadRejected(MESSAGES.size(maxMb));
  }
  let mime = sniffMime(bytes);
  if (mime === "unknown") {
    await remove();
    throw new UploadRejected(MESSAGES.type);
  }
  if (mime === "application/pdf" && isEncryptedPdf(bytes)) {
    await remove();
    throw new UploadRejected(MESSAGES.encrypted);
  }

  let finalPath = path;
  let convertedFromHeic = false;
  if (mime === "image/heic") {
    try {
      const jpeg = await convertHeic({ buffer: Buffer.from(bytes) as unknown as ArrayBufferLike, format: "JPEG", quality: 0.9 });
      bytes = new Uint8Array(jpeg);
    } catch {
      await remove();
      throw new UploadRejected(`${MESSAGES.unreadable} (We couldn't convert this HEIC photo — try sending it as JPG.)`);
    }
    finalPath = path.replace(/\.(heic|heif)$/i, "") + ".jpg";
    const { error: upErr } = await db.storage.from(BUCKET).upload(finalPath, bytes, { contentType: "image/jpeg", upsert: true });
    if (upErr) throw new Error(`Could not store converted photo: ${upErr.message}`);
    await remove();
    mime = "image/jpeg";
    convertedFromHeic = true;
  }

  const out: CheckedUpload = {
    path: finalPath,
    mimeType: mime as CheckedUpload["mimeType"],
    sizeBytes: bytes.length,
    sha256: sha256Hex(bytes),
    pageCount: 1,
    hasTextLayer: null,
    convertedFromHeic,
    quality: { ok: true, message: null, blurScore: null },
  };
  try {
    if (mime === "application/pdf") {
      const info = await inspectPdf(bytes, rules.limits.max_pages_processed);
      out.pageCount = info.pageCount;
      out.hasTextLayer = info.hasTextLayer;
      if (info.pageCount > rules.limits.max_pages_processed) {
        out.quality = { ok: true, message: `This PDF has ${info.pageCount} pages; we'll check the first ${rules.limits.max_pages_processed}.`, blurScore: null };
      }
    } else {
      const img = await inspectImage(bytes);
      const v = judgeQuality(img, rules.quality);
      out.quality = { ok: v.ok, message: v.ok ? null : qualityMessage(v), blurScore: v.blurScore };
    }
  } catch {
    await db.storage.from(BUCKET).remove([finalPath]);
    throw new UploadRejected(MESSAGES.unreadable);
  }
  return out;
}
