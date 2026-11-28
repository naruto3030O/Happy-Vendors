"use client";

/**
 * Browser-side file handling for the document slots (Section 16 "Uploading documents"):
 *  - instant quality check (blur / dark / too small) BEFORE upload, with the pipeline's own maths,
 *  - password-protected PDF detection, page count,
 *  - large photos re-encoded to ≤ 2400 px JPEG (createImageBitmap applies EXIF orientation, so the
 *    result is upright),
 *  - upload straight to Supabase Storage with progress (Vercel caps request bodies at ~4.5 MB).
 * The server re-checks everything after upload (vendor/uploads.ts); this is for speed, not trust.
 */
import { createClient } from "@/lib/supabase/client";
import { ANALYSIS_WIDTH, judgeQuality, laplacianVariance, meanBrightness, qualityMessage, rgbaToGrey, type QualityThresholds } from "./image-quality";

export const BUCKET = "vendor-documents";
export const ACCEPT = "application/pdf,image/jpeg,image/png,image/heic,image/heif,.pdf,.jpg,.jpeg,.png,.heic,.heif";
const MAX_BYTES = 10 * 1024 * 1024;
const COMPRESS_OVER_BYTES = 3 * 1024 * 1024;
const MAX_SIDE = 2400;

export type PreparedFile =
  | { ok: false; error: string }
  | { ok: true; blob: Blob; name: string; contentType: string; pages: number | null; quality: { ok: boolean; message: string | null } | null; compressed: boolean; note?: string };

function kindOf(file: File): "pdf" | "jpeg" | "png" | "heic" | null {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const t = file.type.toLowerCase();
  if (t === "application/pdf" || ext === "pdf") return "pdf";
  if (t === "image/jpeg" || ext === "jpg" || ext === "jpeg") return "jpeg";
  if (t === "image/png" || ext === "png") return "png";
  if (t === "image/heic" || t === "image/heif" || ext === "heic" || ext === "heif") return "heic";
  return null;
}

async function pdfFacts(file: File): Promise<{ encrypted: boolean; pages: number | null }> {
  // /Encrypt sits in the trailer (end of file) or, for linearised files, near the start.
  const head = await file.slice(0, 64 * 1024).text();
  const tail = await file.slice(Math.max(0, file.size - 64 * 1024)).text();
  const encrypted = /\/Encrypt\b/.test(head) || /\/Encrypt\b/.test(tail);
  const whole = file.size <= 8 * 1024 * 1024 ? await file.text() : head + tail;
  const pages = (whole.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length || null;
  return { encrypted, pages };
}

export async function prepareFile(file: File, t: QualityThresholds): Promise<PreparedFile> {
  const kind = kindOf(file);
  if (!kind) return { ok: false, error: "Please upload a PDF, JPG, PNG or HEIC file." };
  if (kind === "pdf") {
    if (file.size > MAX_BYTES) return { ok: false, error: "This PDF is larger than 10 MB. Please upload a smaller copy." };
    const f = await pdfFacts(file);
    if (f.encrypted) return { ok: false, error: "This PDF is password-protected. Please upload an unlocked copy." };
    return { ok: true, blob: file, name: file.name, contentType: "application/pdf", pages: f.pages, quality: null, compressed: false };
  }
  if (kind === "heic") {
    if (file.size > MAX_BYTES) return { ok: false, error: "This photo is larger than 10 MB. Please take it again at a lower resolution." };
    // Most browsers can't decode HEIC; the server converts it to JPEG and checks quality then.
    return { ok: true, blob: file, name: file.name, contentType: "image/heic", pages: 1, quality: null, compressed: false, note: "HEIC photo — we'll convert it and check it after upload." };
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { ok: false, error: "We couldn't open this image. Please try another photo." };
  }
  // Quality, measured like the server: greyscale at 1000 px wide.
  const scale = ANALYSIS_WIDTH / bitmap.width;
  const w = ANALYSIS_WIDTH;
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const grey = rgbaToGrey(ctx.getImageData(0, 0, w, h).data);
  const v = judgeQuality({ blurScore: laplacianVariance(grey, w, h), brightness: meanBrightness(grey), width: bitmap.width, height: bitmap.height }, t);

  let blob: Blob = file;
  let name = file.name;
  let contentType = kind === "png" ? "image/png" : "image/jpeg";
  let compressed = false;
  if (file.size > COMPRESS_OVER_BYTES || Math.max(bitmap.width, bitmap.height) > MAX_SIDE * 1.25) {
    const s = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const out = new OffscreenCanvas(Math.round(bitmap.width * s), Math.round(bitmap.height * s));
    out.getContext("2d")!.drawImage(bitmap, 0, 0, out.width, out.height);
    blob = await out.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    name = name.replace(/\.(png|jpe?g)$/i, "") + ".jpg";
    contentType = "image/jpeg";
    compressed = true;
  }
  bitmap.close();
  if (blob.size > MAX_BYTES) return { ok: false, error: "This photo is larger than 10 MB even after compressing. Please take it again." };
  return { ok: true, blob, name, contentType, pages: 1, quality: { ok: v.ok, message: v.ok ? null : qualityMessage(v) }, compressed };
}

/** <slot>-<random>-<safe original name>: unique per upload (Storage RLS allows insert, not overwrite). */
export function storagePath(ownerId: string, submissionId: string, slot: string, name: string): string {
  const safe = name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "").slice(-60) || "file";
  const rand = Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  return `${ownerId}/${submissionId}/${slot}-${rand}-${safe}`;
}

/** PUT the file into Storage as the signed-in vendor (RLS: own folder only), reporting progress 0–1. */
export async function uploadToStorage(path: string, blob: Blob, contentType: string, onProgress: (p: number) => void): Promise<void> {
  const supabase = createClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Your session has ended. Please sign in again — your application is saved.");
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "");
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(xhr.status === 413 ? "This file is too large." : `Upload failed (${xhr.status}). Please try again.`)));
    xhr.onerror = () => reject(new Error("Network problem while uploading. Check your connection and try again."));
    xhr.send(blob);
  });
  onProgress(1);
}
