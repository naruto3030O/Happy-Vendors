import { describe, expect, it } from "vitest";
import { z } from "zod";
import { extractStructured } from "../structured";
import { AIUnavailableError, type DocumentAIProvider, type ExtractRequest } from "../provider";

const doc = { bytes: new Uint8Array([1]), mimeType: "application/pdf", name: "gst_certificate" };
const schema = z.object({ ok: z.boolean() });

function fake(behaviour: (req: ExtractRequest, call: number) => Promise<string>): DocumentAIProvider & { calls: ExtractRequest[] } {
  const calls: ExtractRequest[] = [];
  return {
    name: "fake",
    model: "fake-1",
    calls,
    async extract(req) {
      calls.push(req);
      return { text: await behaviour(req, calls.length), model: "fake-1", latencyMs: 1 };
    },
  } as DocumentAIProvider & { calls: ExtractRequest[] };
}

const hang = (req: ExtractRequest) =>
  new Promise<string>((_, reject) => setTimeout(() => reject(Object.assign(new Error("model did not answer"), { status: 504 })), req.timeoutMs));

describe("extractStructured time limits (Section 17)", () => {
  it("passes a per-call time limit and an overall deadline to the provider", async () => {
    const ai = fake(async () => '{"ok":true}');
    const before = Date.now();
    const res = await extractStructured(ai, { document: doc, instruction: "x", schema, timeoutMs: 1234, totalBudgetMs: 5000 });
    expect(res.data).toEqual({ ok: true });
    expect(ai.calls[0].timeoutMs).toBe(1234);
    expect(ai.calls[0].deadline).toBeGreaterThanOrEqual(before + 5000);
  });

  it("retries a transient capacity error", async () => {
    const ai = fake(async (_r, n) => {
      if (n === 1) throw Object.assign(new Error("503 high demand"), { status: 503 });
      return '{"ok":true}';
    });
    const res = await extractStructured(ai, { document: doc, instruction: "x", schema, totalBudgetMs: 30_000 });
    expect(res.attempts).toBe(2);
  });

  it("a slow provider fails fast at the deadline instead of retrying for minutes", async () => {
    const ai = fake(hang);
    const started = Date.now();
    await expect(extractStructured(ai, { document: doc, instruction: "x", schema, timeoutMs: 100, totalBudgetMs: 300 })).rejects.toBeInstanceOf(AIUnavailableError);
    expect(ai.calls).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
