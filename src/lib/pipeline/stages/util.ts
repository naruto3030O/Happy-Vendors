import { DOCUMENT_TYPE_LABELS, type DocumentType, type ExtractedField } from "@/lib/ai";
import type { DocCtx, Evidence, Finding, PipelineContext } from "../types";

export const BUCKET = "vendor-documents";

/** The document the AI read as `type` (prefer the one uploaded in the matching slot). */
export function docOfType(ctx: PipelineContext, type: string): DocCtx | undefined {
  const read = ctx.docs.filter((d) => d.reading?.detected_type === type && d.extraction);
  return read.find((d) => d.row.slot === type) ?? read[0];
}

export type FieldHit = Omit<ExtractedField, "value"> & { value: string; doc: DocCtx };

/** An extracted field with its document, or undefined if not read / null value. */
export function field(ctx: PipelineContext, type: string, key: string): FieldHit | undefined {
  const doc = docOfType(ctx, type);
  const f = doc?.extraction?.fields[key];
  if (!doc || !f || f.value === null || f.value.trim() === "") return undefined;
  return { ...f, value: f.value, doc };
}

/** Is an extracted field confident enough to base a mismatch finding on? */
export function confident(ctx: PipelineContext, f: FieldHit | undefined): f is FieldHit {
  return !!f && f.confidence >= ctx.rules.ai.low_confidence_below;
}

export function evidenceOf(f: FieldHit | DocCtx | undefined, extra: Partial<Evidence> = {}): Evidence | null {
  if (!f) return null;
  if ("doc" in f) {
    return { document_id: f.doc.row.id, slot: f.doc.row.slot, page: f.page, snippet: f.snippet, ...extra };
  }
  return { document_id: f.row.id, slot: f.row.slot, ...extra };
}

/** "a cancelled cheque", "an incorporation certificate" */
export function withArticle(type: DocumentType | string): string {
  const label = DOCUMENT_TYPE_LABELS[type as DocumentType] ?? type;
  if (label.startsWith("a ") || label.startsWith("an ")) return label;
  return /^[aeiou]/i.test(label) ? `an ${label}` : `a ${label}`;
}

export function countBySeverity(findings: Finding[]) {
  return findings.reduce<Record<string, number>>((acc, f) => ((acc[f.severity] = (acc[f.severity] ?? 0) + 1), acc), {});
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function emailDomain(email: string | undefined | null): string | undefined {
  const m = (email ?? "").trim().toLowerCase().match(/@([^@\s]+)$/);
  return m?.[1];
}
