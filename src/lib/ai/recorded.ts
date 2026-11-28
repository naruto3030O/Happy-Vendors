/**
 * AI stand-ins that spend no API requests:
 *  - RecordedAI replays a real, earlier Gemini reading of each fixture document (fixtures/<file>.ai.json).
 *    Used by the Vitest integration tests, by `npm run demo:reset` (Section 17 "cached AI extraction for
 *    the prepared fixtures") and by `run:fixture --ai=recorded`.
 *  - UnavailableAI behaves like a provider outage (E13: "AI / lookup service down during a run").
 * The pipeline treats both exactly like the real provider: the replayed JSON still goes through Zod.
 */
import type { DocumentAIProvider, ExtractRequest, ExtractResponse } from "./provider";
import type { DocumentReading } from "./schemas";

export type Recording = {
  /** The model's raw structured answer, exactly as it was validated. */
  reading: DocumentReading;
  model: string;
  recordedAt: string;
  /** Path of the document under fixtures/ this reading belongs to. */
  document: string;
  input: "text layer" | "image";
};

export class RecordedAI implements DocumentAIProvider {
  readonly name = "recorded";
  readonly model: string;

  /** `bySlot`: upload slot → recording (the pipeline names each document by its slot). */
  constructor(private readonly bySlot: Record<string, Recording>) {
    this.model = `recorded(${[...new Set(Object.values(bySlot).map((r) => r.model))].join(", ") || "none"})`;
  }

  async extract(req: ExtractRequest): Promise<ExtractResponse> {
    const r = this.bySlot[req.document.name];
    // 400 = not retryable: a missing recording is a test-setup problem, not an outage.
    if (!r) throw Object.assign(new Error(`No recorded AI reading for the document in slot "${req.document.name}". Run: npm run fixtures:record`), { status: 400 });
    return { text: JSON.stringify(r.reading), model: `recorded:${r.model}`, latencyMs: 0 };
  }
}

export class UnavailableAI implements DocumentAIProvider {
  readonly name = "unavailable";
  readonly model = "simulated-outage";
  async extract(): Promise<ExtractResponse> {
    throw Object.assign(new Error('{"error":{"code":503,"message":"The service is currently unavailable (simulated outage)","status":"UNAVAILABLE"}}'), { status: 503 });
  }
}
