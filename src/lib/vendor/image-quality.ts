/**
 * Image quality maths shared by the browser pre-check and its tests. Pure (no DOM).
 *
 * Mirrors the server check in src/lib/pipeline/files.ts (inspectImage): greyscale, resized to
 * 1000 px wide, 3×3 Laplacian with +128 offset clamped to 0–255, variance of the response.
 * So "looks blurry" in the browser means the same as in the pipeline (threshold 40 by default).
 */
export type QualityThresholds = { blur_min: number; dark_mean_max: number; min_dimension_px: number };

export const ANALYSIS_WIDTH = 1000;

export function laplacianVariance(grey: Uint8Array | Uint8ClampedArray, width: number, height: number): number {
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  const at = (x: number, y: number) => grey[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const lap = at(x, y - 1) + at(x - 1, y) - 4 * at(x, y) + at(x + 1, y) + at(x, y + 1);
      const v = Math.min(255, Math.max(0, lap + 128));
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

export function meanBrightness(grey: Uint8Array | Uint8ClampedArray): number {
  let s = 0;
  for (let i = 0; i < grey.length; i++) s += grey[i];
  return s / grey.length;
}

/** RGBA (canvas ImageData) → luma, same weights as sharp's greyscale (Rec. 601). */
export function rgbaToGrey(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) out[j] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  return out;
}

export type QualityVerdict = { ok: boolean; problems: string[]; blurScore: number; brightness: number; width: number; height: number };

export function judgeQuality(m: { blurScore: number; brightness: number; width: number; height: number }, t: QualityThresholds): QualityVerdict {
  const problems: string[] = [];
  if (m.blurScore < t.blur_min) problems.push("looks blurry");
  if (m.brightness < t.dark_mean_max) problems.push("is too dark");
  if (Math.min(m.width, m.height) < t.min_dimension_px) problems.push("is too small to read");
  return { ok: problems.length === 0, problems, ...m, blurScore: Math.round(m.blurScore * 10) / 10, brightness: Math.round(m.brightness) };
}

/** "This photo looks blurry and is too dark — retake?" */
export function qualityMessage(v: QualityVerdict): string {
  return `This photo ${v.problems.join(" and ")} — retake it?`;
}
