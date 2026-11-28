/**
 * Stages 1–4: intake → document_quality → classify → extract.
 * The AI is used ONLY in classify/extract (one combined read per document) and only to read.
 */
import { PDFDocument } from "pdf-lib";
import { KEY_FIELDS, isExtractable, readDocument, storedReadingFor, type StoredReading } from "@/lib/ai";
import { makeFinding } from "../findings";
import { inspectImage, inspectPdf, isEncryptedPdf, sha256Hex, sniffMime } from "../files";
import type { Finding, StageDef } from "../types";
import { BUCKET, evidenceOf, plural, withArticle } from "./util";

// ───────────────────────────────────────────────────────────── 1. intake

export const intake: StageDef = {
  key: "intake",
  label: "Intake",
  async run(ctx) {
    const findings: Finding[] = [];
    const maxBytes = ctx.rules.limits.max_file_mb * 1024 * 1024;
    const bySha = new Map<string, string>();
    const files: unknown[] = [];

    if (ctx.docs.length > ctx.rules.limits.max_files_per_submission) {
      findings.push(
        makeFinding(ctx.rules, "intake", "FILE_TOO_LARGE", {
          internal: `${ctx.docs.length} files uploaded; limit is ${ctx.rules.limits.max_files_per_submission}.`,
          vars: { slot: "other" },
        }),
      );
    }

    // Download all files in parallel; checks below stay in upload order (duplicate detection needs order).
    const downloads = await Promise.all(ctx.docs.map((d) => ctx.db.storage.from(BUCKET).download(d.row.storage_path)));
    for (const [i, d] of ctx.docs.entries()) {
      const { data, error } = downloads[i];
      if (error || !data) {
        d.rejected = true;
        findings.push(
          makeFinding(ctx.rules, "intake", "MISSING_DOCUMENT", {
            internal: `File for slot ${d.row.slot} missing from storage (${error?.message ?? "no data"}).`,
            vars: { slot: d.row.slot },
            evidence: evidenceOf(d),
          }),
        );
        continue;
      }
      d.bytes = new Uint8Array(await data.arrayBuffer());
      d.sniffedMime = sniffMime(d.bytes);
      d.sha256 = sha256Hex(d.bytes);
      const problems: string[] = [];

      if (d.bytes.length > maxBytes) {
        d.rejected = true;
        problems.push("too large");
        findings.push(
          makeFinding(ctx.rules, "intake", "FILE_TOO_LARGE", {
            internal: `${(d.bytes.length / 1048576).toFixed(1)} MB > ${ctx.rules.limits.max_file_mb} MB.`,
            vars: { slot: d.row.slot },
            evidence: evidenceOf(d),
          }),
        );
      }
      if (d.sniffedMime === "unknown") {
        d.rejected = true;
        problems.push("not an allowed file type");
        findings.push(
          makeFinding(ctx.rules, "intake", "FILE_TYPE_INVALID", {
            internal: `Magic bytes don't match PDF/JPEG/PNG/HEIC (declared ${d.row.mime_type ?? "unknown"}).`,
            vars: { slot: d.row.slot },
            actual: d.row.mime_type,
            evidence: evidenceOf(d),
          }),
        );
      } else if (d.sniffedMime === "application/pdf" && isEncryptedPdf(d.bytes)) {
        d.rejected = true;
        problems.push("password-protected");
        findings.push(
          makeFinding(ctx.rules, "intake", "PASSWORD_PROTECTED", {
            internal: "PDF has an /Encrypt dictionary.",
            vars: { slot: d.row.slot },
            evidence: evidenceOf(d),
          }),
        );
      }
      const dupOf = bySha.get(d.sha256);
      if (dupOf) {
        d.rejected = true;
        problems.push(`same file as ${dupOf}`);
        findings.push(
          makeFinding(ctx.rules, "intake", "DUPLICATE_FILE", {
            internal: `Identical file (sha256 ${d.sha256.slice(0, 12)}…) also uploaded as ${dupOf}.`,
            vars: { slot: d.row.slot },
            evidence: evidenceOf(d),
          }),
        );
      } else bySha.set(d.sha256, d.row.slot);

      await ctx.db
        .from("documents")
        .update({ sha256: d.sha256, size_bytes: d.bytes.length, mime_type: d.sniffedMime === "unknown" ? d.row.mime_type : d.sniffedMime })
        .eq("id", d.row.id);
      files.push({ slot: d.row.slot, type: d.sniffedMime, kb: Math.round(d.bytes.length / 1024), sha256: d.sha256.slice(0, 12), problems });
    }

    const ok = ctx.docs.filter((d) => !d.rejected).length;
    return {
      summary: `${plural(ctx.docs.length, "file")} received; ${ok} accepted for checking.`,
      output: { files },
      findings,
    };
  },
};

// ───────────────────────────────────────────────────────────── 2. document_quality

export async function firstPages(bytes: Uint8Array, n: number): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, Array.from({ length: Math.min(n, src.getPageCount()) }, (_, i) => i));
  pages.forEach((p) => out.addPage(p));
  return out.save();
}

export const documentQuality: StageDef = {
  key: "document_quality",
  label: "Document quality",
  async run(ctx) {
    const findings: Finding[] = [];
    const q = ctx.rules.quality;
    const maxPages = ctx.rules.limits.max_pages_processed;
    const report: unknown[] = [];

    for (const d of ctx.docs) {
      if (d.rejected || !d.bytes) continue;
      const update: Record<string, unknown> = {};
      try {
        if (d.sniffedMime === "application/pdf") {
          const info = await inspectPdf(d.bytes, maxPages);
          d.pageCount = info.pageCount;
          d.hasTextLayer = info.hasTextLayer;
          d.pdfText = info.text;
          d.aiMime = "application/pdf";
          // Digital PDF → the AI reads its text layer (only the first maxPages pages were extracted).
          // Scanned PDF (no text layer) → the vision model reads the pages themselves.
          if (info.hasTextLayer) d.aiText = info.text;
          else d.aiBytes = info.pageCount > maxPages ? await firstPages(d.bytes, maxPages) : d.bytes;
          if (info.pageCount > maxPages) {
            findings.push(
              makeFinding(ctx.rules, "document_quality", "PAGES_TRUNCATED", {
                internal: `${info.pageCount} pages; only the first ${maxPages} were processed.`,
                evidence: evidenceOf(d),
              }),
            );
          }
          // Digital PDFs are legible by construction; scans (no text layer) are judged by the vision model.
          d.legible = info.hasTextLayer ? true : undefined;
          Object.assign(update, { page_count: info.pageCount, has_text_layer: info.hasTextLayer, legible: d.legible ?? null });
          report.push({ slot: d.row.slot, kind: info.hasTextLayer ? "digital PDF" : "scanned PDF", pages: info.pageCount });
        } else {
          const img = await inspectImage(d.bytes);
          d.blurScore = img.blurScore;
          d.aiMime = "image/jpeg";
          d.aiBytes = img.normalized;
          d.pageCount = 1;
          const problems: string[] = [];
          if (img.blurScore < q.blur_min) problems.push("it looks blurry");
          if (img.brightness < q.dark_mean_max) problems.push("it's too dark");
          if (Math.min(img.width, img.height) < q.min_dimension_px) problems.push("the image is too small");
          d.legible = problems.length === 0;
          if (img.rotated) {
            findings.push(
              makeFinding(ctx.rules, "document_quality", "AUTO_ROTATED", {
                internal: `EXIF orientation ${img.orientation}; rotated upright automatically.`,
                evidence: evidenceOf(d),
              }),
            );
          }
          if (problems.length) {
            d.rejected = true; // don't spend AI tokens on an unreadable photo
            findings.push(
              makeFinding(ctx.rules, "document_quality", "ILLEGIBLE_DOCUMENT", {
                internal: `Blur score ${img.blurScore} (min ${q.blur_min}), brightness ${img.brightness}, ${img.width}×${img.height}px: ${problems.join(", ")}.`,
                vars: { slot: d.row.slot, detail: problems.join(" and ") },
                actual: `blur ${img.blurScore}`,
                expected: `blur ≥ ${q.blur_min}`,
                evidence: evidenceOf(d),
              }),
            );
          }
          Object.assign(update, { page_count: 1, has_text_layer: false, blur_score: img.blurScore, legible: d.legible });
          report.push({ slot: d.row.slot, kind: "photo", blurScore: img.blurScore, brightness: img.brightness, size: `${img.width}×${img.height}`, legible: d.legible });
        }
      } catch (e) {
        d.rejected = true;
        findings.push(
          makeFinding(ctx.rules, "document_quality", "ILLEGIBLE_DOCUMENT", {
            internal: `Could not open file: ${e instanceof Error ? e.message : String(e)}`,
            vars: { slot: d.row.slot, detail: "we couldn't open the file" },
            evidence: evidenceOf(d),
          }),
        );
      }
      if (Object.keys(update).length) await ctx.db.from("documents").update(update).eq("id", d.row.id);
    }
    const bad = findings.filter((f) => f.check_code === "ILLEGIBLE_DOCUMENT").length;
    return {
      summary: bad ? `${plural(bad, "document")} not readable enough to check.` : "All documents are clear enough to read.",
      output: { documents: report, blurThreshold: q.blur_min },
      findings,
    };
  },
};

// ───────────────────────────────────────────────────────────── 3. classify (AI read)

export const classify: StageDef = {
  key: "classify",
  label: "Classify documents (AI)",
  async run(ctx) {
    const findings: Finding[] = [];
    const toRead = ctx.docs.filter((d) => !d.rejected && (d.aiBytes || d.aiText !== undefined));
    if (!toRead.length) return { status: "skipped", summary: "No readable documents to classify.", findings };

    await Promise.all(
      toRead.map(async (d) => {
        // Smart upload already read these exact bytes (same sha256): reuse that reading, no second AI call.
        const stored = d.sha256 ? storedReadingFor(d.row.ai_reading, d.sha256) : null;
        if (stored) {
          d.reading = stored.reading;
          d.extraction = stored.extraction;
          d.aiModel = `${stored.model} · read at upload (${stored.latencyMs} ms) · reused for the same file · ${stored.input}`;
          return;
        }
        try {
          const r = await readDocument(ctx.ai, d.aiText !== undefined ? { text: d.aiText, mimeType: d.aiMime!, name: d.row.slot } : { bytes: d.aiBytes!, mimeType: d.aiMime!, name: d.row.slot });
          d.reading = r.reading;
          d.extraction = r.extraction;
          d.aiModel = `${r.meta.model} · ${r.meta.latencyMs} ms · ${plural(r.meta.attempts, "attempt")} · ${d.aiText !== undefined ? "text layer" : "image"}`;
          d.aiFallbacks = r.meta.fallbacks;
          // Keep the reading with the exact bytes it came from: a re-run of this case reuses it
          // (no second AI call for the same file); a changed file has a different sha256 and is read again.
          if (d.sha256) {
            const stored: StoredReading = { sha256: d.sha256, reading: r.reading, model: r.meta.model, latencyMs: r.meta.latencyMs, readAt: ctx.now().toISOString(), input: d.aiText !== undefined ? "text layer" : "image" };
            await ctx.db.from("documents").update({ ai_reading: stored }).eq("id", d.row.id);
          }
        } catch (e) {
          d.aiError = e instanceof Error ? e.message : String(e);
        }
      }),
    );

    const out: unknown[] = [];
    for (const d of toRead) {
      if (!d.reading) {
        // Fail safe, never fail silent: route to a human, never auto-approve.
        findings.push(
          makeFinding(ctx.rules, "classify", "AI_UNAVAILABLE", {
            internal: `Automated check unavailable for ${d.row.slot}: ${(d.aiError ?? "").slice(0, 300)}`,
            evidence: evidenceOf(d),
          }),
        );
        out.push({ slot: d.row.slot, error: "automated check unavailable" });
        continue;
      }
      const r = d.reading;
      await ctx.db.from("documents").update({ detected_type: r.detected_type, legible: d.legible ?? r.legible }).eq("id", d.row.id);
      out.push({ slot: d.row.slot, detected: r.detected_type, confidence: r.confidence, legible: r.legible, reason: r.reason, model: d.aiModel, ...(d.aiFallbacks?.length ? { fellBackPast: d.aiFallbacks } : {}) });

      if (!r.legible) {
        findings.push(
          makeFinding(ctx.rules, "classify", "ILLEGIBLE_DOCUMENT", {
            internal: `AI could not read the key text: ${r.reason}`,
            vars: { slot: d.row.slot, detail: "the text isn't readable" },
            evidence: evidenceOf(d),
          }),
        );
      }
      if (r.detected_type !== d.row.slot) {
        const sure = r.confidence >= ctx.rules.ai.wrong_slot_min_confidence;
        const code = r.detected_type === "unknown" ? "UNKNOWN_DOCUMENT" : sure ? "WRONG_DOCUMENT_IN_SLOT" : "LOW_CONFIDENCE";
        findings.push(
          makeFinding(ctx.rules, "classify", code, {
            internal: `Uploaded as ${d.row.slot}, classified as ${r.detected_type} (confidence ${r.confidence}). ${r.reason}`,
            expected: d.row.slot,
            actual: r.detected_type,
            vars: { slot: d.row.slot, detected: withArticle(r.detected_type) },
            evidence: evidenceOf(d),
          }),
        );
      }
    }
    const ok = toRead.filter((d) => d.reading && d.reading.detected_type === d.row.slot).length;
    return {
      summary: `${ok} of ${plural(toRead.length, "document")} match the slot they were uploaded in.`,
      output: { documents: out, provider: ctx.ai.name },
      findings,
    };
  },
};

// ───────────────────────────────────────────────────────────── 4. extract

export const extract: StageDef = {
  key: "extract",
  label: "Extract fields (AI)",
  async run(ctx) {
    const findings: Finding[] = [];
    const read = ctx.docs.filter((d) => d.reading);
    if (!read.length) return { status: "skipped", summary: "Nothing to extract (no document was read).", findings };

    const out: Record<string, unknown> = {};
    let fieldCount = 0;
    for (const d of read) {
      const type = d.reading!.detected_type;
      const ex = d.extraction;
      if (!ex || !isExtractable(type)) {
        out[d.row.slot] = { type, fields: null };
        continue;
      }
      const keys = KEY_FIELDS[type];
      const keyConf = keys.map((k) => ex.fields[k]?.confidence ?? 0);
      const minConf = keyConf.length ? Math.min(...keyConf) : 0;
      await ctx.db
        .from("documents")
        .update({ extracted: { type, fields: ex.fields, suspicious_text: ex.suspicious_text }, extraction_confidence: minConf })
        .eq("id", d.row.id);

      out[d.row.slot] = {
        type,
        fields: Object.fromEntries(Object.entries(ex.fields).map(([k, v]) => [k, { value: v.value, confidence: v.confidence }])),
      };
      fieldCount += Object.values(ex.fields).filter((v) => v.value !== null).length;

      // Low confidence on a key field → human (only for documents in the right slot and legible;
      // wrong/illegible documents already have their own finding).
      if (type === d.row.slot && d.reading!.legible) {
        for (const k of keys) {
          const f = ex.fields[k];
          if (!f || f.value === null || f.confidence < ctx.rules.ai.low_confidence_below) {
            findings.push(
              makeFinding(ctx.rules, "extract", "LOW_CONFIDENCE", {
                internal: `${type}.${k} read with confidence ${f?.confidence ?? 0} (value ${JSON.stringify(f?.value ?? null)}).`,
                field: k,
                actual: f?.value ?? null,
                evidence: { document_id: d.row.id, slot: d.row.slot, page: f?.page ?? null, snippet: f?.snippet ?? null },
              }),
            );
          }
        }
      }
    }
    return {
      summary: `Read ${plural(fieldCount, "field")} from ${plural(read.length, "document")}.`,
      output: { documents: out },
      findings,
    };
  },
};
