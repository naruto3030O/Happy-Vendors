import "server-only";
/**
 * Dev mode on the vendor side: choosing a Section 18 test case puts that case's documents into the
 * supplier's draft exactly as if they had been uploaded from the browser (same storage folder, same
 * server-side checks in attachDocument). The documents are then read by the AI as usual — or, when
 * asked, from the recorded real readings next to the fixture files (no API calls; Section 17
 * "demo mode uses cached AI extraction", clearly labelled in the UI).
 */
import fs from "node:fs";
import path from "node:path";
import { BUCKET } from "@/lib/pipeline/stages/util";
import type { Db, Rules } from "@/lib/pipeline/types";
import { FIXTURES } from "../../../fixtures/definitions";
import { attachDocument, removeDocument, type Draft, type DraftDocument } from "./draft";
import { DOCUMENT_SLOTS, type DocumentSlot } from "./form";

const MIME: Record<string, string> = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };
const DIR = path.join(process.cwd(), "fixtures");

export function fixtureFiles(fixtureId: string, which: "documents" | "resubmit" = "documents") {
  const fx = FIXTURES.find((f) => f.id === fixtureId);
  if (!fx) return null;
  const docs = which === "documents" ? fx.documents : (fx.resubmit?.documents ?? []);
  return docs.map((d) => ({ slot: d.slot as DocumentSlot, file: path.join(DIR, d.path), name: path.basename(d.path), recording: path.join(DIR, `${d.path}.ai.json`) }));
}

/** Upload one fixture file into the owner's folder for a submission; returns the storage path. */
export async function uploadFixtureFile(db: Db, ownerId: string, submissionId: string, f: { slot: string; file: string; name: string }): Promise<string> {
  const bytes = fs.readFileSync(f.file);
  const rand = Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  const p = `${ownerId}/${submissionId}/${f.slot}-${rand}-${f.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-")}`;
  const { error } = await db.storage.from(BUCKET).upload(p, bytes, { contentType: MIME[path.extname(f.name).toLowerCase()] ?? "application/octet-stream", upsert: false });
  if (error) throw new Error(`Could not upload ${f.name}: ${error.message}`);
  return p;
}

/**
 * Replace every document in the draft with the test case's documents. With `recorded`, the stored
 * real reading of each file is attached too, so reading it later costs no API request.
 */
export async function attachFixtureDocuments(db: Db, ownerId: string, rules: Rules, draft: Draft, fixtureId: string, opts: { recorded: boolean }): Promise<DraftDocument[]> {
  const files = fixtureFiles(fixtureId);
  if (!files) throw new Error("Unknown test case.");
  for (const slot of DOCUMENT_SLOTS) if (draft.documents.some((d) => d.slot === slot)) await removeDocument(db, ownerId, slot);
  const out: DraftDocument[] = [];
  for (const f of files) {
    const storagePath = await uploadFixtureFile(db, ownerId, draft.submissionId, f);
    const doc = await attachDocument(db, ownerId, rules, { slot: f.slot, path: storagePath });
    if (opts.recorded && fs.existsSync(f.recording)) {
      const rec = JSON.parse(fs.readFileSync(f.recording, "utf8")) as { reading: unknown; model?: string; latencyMs?: number; input?: string };
      const { data: row } = await db.from("documents").select("sha256").eq("id", doc.id).single();
      if (row?.sha256) {
        await db.from("documents").update({ ai_reading: { sha256: row.sha256, reading: rec.reading, model: `recorded (${rec.model ?? "gemini"})`, latencyMs: rec.latencyMs ?? 0, readAt: new Date().toISOString(), input: rec.input ?? "image" } }).eq("id", doc.id);
      }
    }
    out.push(doc);
  }
  return out;
}
