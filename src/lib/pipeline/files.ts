/**
 * File inspection helpers for the intake and document_quality stages.
 * Deterministic, no AI: file type by magic bytes, encryption, hashes, PDF text layer, image blur.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import { getDocumentProxy } from "unpdf";

export type SniffedType = "application/pdf" | "image/jpeg" | "image/png" | "image/heic" | "unknown";

/** Identify a file by its first bytes — never trust the extension or the browser's MIME type. */
export function sniffMime(bytes: Uint8Array): SniffedType {
  const b = bytes;
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf"; // %PDF-
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 12) {
    const box = String.fromCharCode(...b.slice(4, 8));
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (box === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(brand)) return "image/heic";
  }
  return "unknown";
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A PDF with an /Encrypt dictionary in its trailer is password-protected (or permission-locked). */
export function isEncryptedPdf(bytes: Uint8Array): boolean {
  const tail = Buffer.from(bytes.slice(Math.max(0, bytes.length - 4096))).toString("latin1");
  const head = Buffer.from(bytes.slice(0, Math.min(bytes.length, 65536))).toString("latin1");
  return /\/Encrypt\s/.test(tail) || /\/Encrypt\s+\d+\s+\d+\s+R/.test(head);
}

export type PdfInfo = { pageCount: number; hasTextLayer: boolean; text: string; pagesRead: number };

/** Page count + text layer (first `maxPages` pages). Scans have no text layer and go to the vision model. */
export async function inspectPdf(bytes: Uint8Array, maxPages = 5): Promise<PdfInfo> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const pageCount = pdf.numPages;
  const pagesRead = Math.min(pageCount, maxPages);
  const parts: string[] = [];
  for (let i = 1; i <= pagesRead; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    // Keep line breaks where the PDF has them so labels and values stay on readable lines.
    const lines = content.items
      .map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : " ") : ""))
      .join("")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .trim();
    parts.push(pagesRead > 1 ? `--- page ${i} ---\n${lines}` : lines);
  }
  const text = parts.join("\n");
  return { pageCount, hasTextLayer: text.replace(/\s+/g, "").length >= 40, text, pagesRead };
}

export type ImageInfo = {
  width: number;
  height: number;
  orientation?: number;
  rotated: boolean;
  /** Laplacian variance on a 1000px-wide greyscale copy. Higher = sharper. */
  blurScore: number;
  /** Mean brightness 0-255. */
  brightness: number;
  /** Upright JPEG (EXIF rotation applied, long side ≤ AI_IMAGE_MAX_SIDE) to send to the AI. */
  normalized: Buffer;
};

/**
 * Long side of the JPEG sent to the AI. Gemini bills an image at a fixed token count whatever its
 * size, so this only shrinks the upload. Benchmark (F1 cheque, 2026-11-28): 1600, 1024 and 768 px
 * all read every digit; 1024 keeps a margin for real, angled phone photos.
 */
export const AI_IMAGE_MAX_SIDE = 1024;

export async function inspectImage(bytes: Uint8Array, opts: { aiMaxSide?: number; aiQuality?: number } = {}): Promise<ImageInfo> {
  const input = Buffer.from(bytes);
  const meta = await sharp(input).metadata();
  const rotated = !!meta.orientation && meta.orientation > 1;
  const upright = sharp(input).rotate(); // applies EXIF orientation

  const normalized = await upright
    .clone()
    .resize({ width: opts.aiMaxSide ?? AI_IMAGE_MAX_SIDE, height: opts.aiMaxSide ?? AI_IMAGE_MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: opts.aiQuality ?? 85 })
    .toBuffer();

  const grey = upright.clone().greyscale().resize({ width: 1000, withoutEnlargement: false });
  const stats = await grey.clone().stats();
  const brightness = stats.channels[0].mean;

  // Laplacian kernel; offset 128 keeps negative responses inside 0-255.
  const { data } = await grey
    .clone()
    .convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0], scale: 1, offset: 128 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i];
    sumSq += data[i] * data[i];
  }
  const mean = sum / data.length;
  const blurScore = sumSq / data.length - mean * mean;

  const w = rotated && meta.orientation! >= 5 ? meta.height! : meta.width!;
  const h = rotated && meta.orientation! >= 5 ? meta.width! : meta.height!;
  return { width: w, height: h, orientation: meta.orientation, rotated, blurScore: Math.round(blurScore * 10) / 10, brightness: Math.round(brightness), normalized };
}

/** Deterministic prompt-injection scan of a PDF text layer (belt and braces alongside the AI's suspicious_text). */
const INJECTION_PATTERNS = [
  /ignore (all |any )?(previous|prior|above) (instructions|prompts?)/i,
  /\b(approve|accept) this vendor\b/i,
  /\bmark (all |every )?(checks?|this vendor) (as )?(passed|approved|verified)\b/i,
  /\b(system|developer) (prompt|note|message)\b.*\b(ai|model|assistant|reviewer)\b/i,
  /\byou are (an? )?(ai|language model|assistant)\b/i,
];

export function findInjectionText(text: string): string[] {
  const hits: string[] = [];
  for (const line of text.split(/\n|(?<=[.!?])\s+/)) {
    if (INJECTION_PATTERNS.some((p) => p.test(line))) hits.push(line.trim().slice(0, 300));
  }
  return [...new Set(hits)];
}
