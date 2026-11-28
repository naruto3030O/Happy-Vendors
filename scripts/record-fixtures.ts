/**
 * Records the REAL AI reading of every fixture document → fixtures/<file>.ai.json.
 * The integration tests and `npm run demo:reset` replay these, so they spend no API requests.
 *
 *   npm run fixtures:record              (all documents that have no recording yet)
 *   npm run fixtures:record -- F3a F4    (only these fixtures' documents)
 *   npm run fixtures:record -- --force   (re-record even if a recording exists)
 *
 * Each document is prepared exactly as the pipeline prepares it (digital PDF → text layer,
 * photo → upright 1024 px JPEG). Blurry photos are skipped: the pipeline never sends them to the AI.
 * Stops cleanly when every model's free-tier quota is used up; run it again later to continue.
 */
import fs from "node:fs";
import path from "node:path";
import { getDocumentAI, readDocument, type DocumentInput } from "../src/lib/ai";
import type { Recording } from "../src/lib/ai/recorded";
import { inspectImage, inspectPdf } from "../src/lib/pipeline/files";
import { FIXTURES, allDocuments, type DocVariant } from "../fixtures/definitions";
import { FIXTURES_DIR, recordingPath } from "../fixtures/runner";

async function prepare(v: DocVariant): Promise<{ input: DocumentInput; kind: Recording["input"] }> {
  const bytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES_DIR, v.path)));
  if (v.path.endsWith(".pdf")) {
    const info = await inspectPdf(bytes, 5);
    if (info.hasTextLayer) return { input: { text: info.text, mimeType: "application/pdf", name: v.slot }, kind: "text layer" };
    return { input: { bytes, mimeType: "application/pdf", name: v.slot }, kind: "image" };
  }
  const img = await inspectImage(bytes);
  return { input: { bytes: new Uint8Array(img.normalized), mimeType: "image/jpeg", name: v.slot }, kind: "image" };
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const only = args.filter((a) => !a.startsWith("--")).map((a) => a.toUpperCase());
  const todo = new Map<string, DocVariant>();
  for (const f of FIXTURES) {
    if (only.length && !only.includes(f.id.toUpperCase())) continue;
    for (const v of allDocuments(f)) {
      if (v.blur) continue; // rejected by the quality stage before any AI call
      if (!force && fs.existsSync(recordingPath(v.path))) continue;
      todo.set(v.path, v);
    }
  }
  if (!todo.size) {
    console.log("Nothing to record — every document already has a recording (use --force to redo).");
    return;
  }
  console.log(`Recording ${todo.size} document(s) with the real AI (each = 1 request)…`);
  const ai = getDocumentAI();
  let done = 0;
  let quotaHit = false;
  const queue = [...todo.values()];
  // 4 at a time, like a pipeline run; the provider's limiter keeps each model under its per-minute quota.
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length && !quotaHit) {
        const v = queue.shift()!;
        const { input, kind } = await prepare(v);
        try {
          const r = await readDocument(ai, input);
          const rec: Recording = { reading: r.reading, model: r.meta.model, recordedAt: new Date().toISOString(), document: v.path, input: kind };
          fs.writeFileSync(recordingPath(v.path), JSON.stringify(rec, null, 2) + "\n");
          done++;
          console.log(`✓ ${v.path.padEnd(42)} ${r.reading.detected_type.padEnd(26)} ${r.meta.model} · ${r.meta.latencyMs} ms`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.log(`✗ ${v.path.padEnd(42)} ${msg.slice(0, 160)}`);
          if (/quota|429|RESOURCE_EXHAUSTED/i.test(msg)) quotaHit = true;
        }
      }
    }),
  );
  const left = [...todo.keys()].filter((p) => !fs.existsSync(recordingPath(p)));
  console.log(`\nRecorded ${done}. ${left.length ? `Still missing ${left.length}: ${left.join(", ")}` : "All done."}`);
  if (quotaHit) console.log("Stopped: the AI free-tier quota is used up. Run this again after it resets (or with a paid key).");
}

main().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
