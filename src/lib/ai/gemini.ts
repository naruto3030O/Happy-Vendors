import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { SYSTEM_RULES, type DocumentAIProvider, type ExtractRequest, type ExtractResponse } from "./provider";

/**
 * Gemini Flash adapter. Server-only: the API key never reaches the browser.
 *
 * Model fallback: quotas and capacity are per model, so when the primary model is overloaded
 * (503) or rate-limited (429) we try the next model in the list before giving up. Any other
 * error (bad request, auth) is thrown immediately — a fallback wouldn't help.
 */
export class GeminiProvider implements DocumentAIProvider {
  readonly name = "gemini";
  readonly model: string;
  private readonly models: string[];
  private client: GoogleGenAI;

  constructor(opts: { apiKey: string; model?: string; fallbackModels?: string[] }) {
    this.client = new GoogleGenAI({ apiKey: opts.apiKey });
    this.model = opts.model ?? "gemini-3.8-flash";
    this.models = [this.model, ...(opts.fallbackModels ?? ["gemini-3.5-flash", "gemini-flash-latest"]).filter((m) => m && m !== this.model)];
  }

  async extract(req: ExtractRequest): Promise<ExtractResponse> {
    let capacityError: unknown;
    let lastError: unknown;
    for (const model of this.models) {
      try {
        return await this.call(model, req);
      } catch (e) {
        lastError = e;
        if (isCapacityError(e)) capacityError ??= e;
        // Capacity problems, or a fallback model this account cannot use (404): try the next model.
        else if (!(model !== this.model && isModelUnavailable(e))) throw e;
      }
    }
    // Prefer the capacity error so the caller's retry-with-backoff kicks in.
    throw capacityError ?? lastError;
  }

  private async call(model: string, req: ExtractRequest): Promise<ExtractResponse> {
    const started = Date.now();
    const parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] = [
      { inlineData: { mimeType: req.document.mimeType, data: Buffer.from(req.document.bytes).toString("base64") } },
      { text: req.instruction },
    ];
    if (req.feedback) parts.push({ text: req.feedback });

    const res = await this.client.models.generateContent({
      model,
      contents: [{ role: "user", parts }],
      config: {
        systemInstruction: SYSTEM_RULES,
        responseMimeType: "application/json",
        responseJsonSchema: req.jsonSchema,
        temperature: 0,
        // Gemini 3 models take a thinking level; 2.5 models a budget. Keep reasoning short for speed.
        thinkingConfig: model.startsWith("gemini-2.5") ? { thinkingBudget: 512 } : { thinkingLevel: ThinkingLevel.LOW },
        abortSignal: req.signal,
      },
    });

    return {
      text: res.text ?? "",
      model,
      latencyMs: Date.now() - started,
      usage: {
        inputTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
      },
    };
  }
}

function isCapacityError(e: unknown) {
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  return status === 429 || status === 503 || /\b(429|503)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded|high demand/i.test(msg);
}

function isModelUnavailable(e: unknown) {
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  return status === 404 || /\b404\b|NOT_FOUND|no longer available/i.test(msg);
}
