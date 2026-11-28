/**
 * AI reading speed/accuracy benchmark on fixture F1 (real Gemini calls: 4 requests per config).
 *   npm run bench:ai -- --input=pdf  --thinking=low     --photo=2000   (the Phase 3/4 setup)
 *   npm run bench:ai -- --input=text --thinking=minimal --photo=1280
 *   npm run bench:ai -- --only=cancelled_cheque --photo=1024     (one request)
 * Reads the 4 documents IN PARALLEL like the pipeline does and checks every key value against
 * what is printed on the documents (fixtures/definitions.ts).
 */
import fs from "node:fs/promises";
import { getFixture } from "../fixtures/definitions";
import { GeminiProvider, type Thinking } from "../src/lib/ai/gemini";
import { readDocument } from "../src/lib/ai/tasks";
import { inspectImage, inspectPdf } from "../src/lib/pipeline/files";
import { sanitizeId } from "../src/lib/validators";

const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const input = arg("input", "text");
const thinking = arg("thinking", "minimal") as Thinking;
const photo = Number(arg("photo", "1600"));
const fx = getFixture(arg("fixture", "F1"));

const norm = (s: string | null | undefined) => sanitizeId(String(s ?? "")).replace(/[^A-Z0-9]/g, "");
const EXPECT: Record<string, Record<string, string>> = {
  gst_certificate: { gstin: fx.docs.gstin, legal_name: fx.docs.legal_name },
  pan_card: { pan: fx.docs.pan, name: fx.docs.legal_name },
  incorporation_certificate: { cin_or_llpin: fx.docs.cin, company_name: fx.docs.legal_name, pan: fx.docs.pan },
  cancelled_cheque: { ifsc: fx.docs.ifsc, account_number: fx.docs.account_number, bank_name: fx.docs.bank_name, account_holder_name: fx.docs.cheque_holder_name },
};

async function main() {
  const ai = new GeminiProvider({
    apiKey: process.env.GEMINI_API_KEY!,
    model: process.env.GEMINI_MODEL || undefined,
    fallbackModels: process.env.GEMINI_FALLBACK_MODELS?.split(",").map((s) => s.trim()).filter(Boolean),
    thinking,
  });
  console.log(`\n${fx.id} · input=${input} · thinking=${thinking} · photo=${photo}px · model=${ai.model}`);
  const only = arg("only", "");
  const docs = (["gst_certificate", "pan_card", "cancelled_cheque", "incorporation_certificate"] as const).filter((d) => !only || d === only);
  const prepared = await Promise.all(
    docs.map(async (slot) => {
      const file = fx.documents.find((d) => d.slot === slot && !d.file.startsWith("resubmit/"))!.file;
      const bytes = new Uint8Array(await fs.readFile(`fixtures/${fx.id}/${file}`));
      if (file.endsWith(".pdf")) {
        if (input === "text") return { slot, doc: { text: (await inspectPdf(bytes)).text, mimeType: "application/pdf", name: slot }, size: "text" };
        return { slot, doc: { bytes, mimeType: "application/pdf", name: slot }, size: `${Math.round(bytes.length / 1024)} KB pdf` };
      }
      const img = await inspectImage(bytes, { aiMaxSide: photo });
      return { slot, doc: { bytes: new Uint8Array(img.normalized), mimeType: "image/jpeg", name: slot }, size: `${Math.round(img.normalized.length / 1024)} KB jpg` };
    }),
  );
  const t0 = Date.now();
  const results = await Promise.all(
    prepared.map(async (p) => {
      const s = Date.now();
      try {
        const r = await readDocument(ai, p.doc);
        return { ...p, r, err: undefined as string | undefined, ms: Date.now() - s };
      } catch (e) {
        return { ...p, r: undefined, err: (e as Error).message, ms: Date.now() - s };
      }
    }),
  );
  const wall = Date.now() - t0;
  let wrong = 0;
  for (const x of results) {
    if (!x.r) {
      wrong++;
      console.log(`  ✗ ${x.slot.padEnd(26)} ${x.ms} ms  ERROR ${x.err}`);
      continue;
    }
    const f = x.r.extraction?.fields ?? {};
    const checks = Object.entries(EXPECT[x.slot]).map(([k, v]) => {
      const got = f[k]?.value;
      const ok = norm(got) === norm(v);
      if (!ok) wrong++;
      return `${ok ? "✓" : "✗"} ${k}=${got ?? "null"}${ok ? "" : ` (expected ${v})`}`;
    });
    const u = x.r.meta.usage;
    console.log(
      `  ${x.r.reading.detected_type === x.slot ? "✓" : "✗"} ${x.slot.padEnd(26)} ${String(x.ms).padStart(6)} ms  ${x.r.meta.model} · ${x.size} · in ${u.inputTokens} / out ${u.outputTokens} / think ${u.thinkingTokens} tok · ${x.r.meta.attempts} attempt(s)${x.r.meta.fallbacks.length ? `\n      fell back past: ${x.r.meta.fallbacks.join("; ")}` : ""}\n      ${checks.join("  ")}`,
    );
  }
  console.log(`  wall time (4 docs in parallel): ${(wall / 1000).toFixed(1)} s · ${wrong ? `${wrong} WRONG value(s)` : "all values correct"}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
