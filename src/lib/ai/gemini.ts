import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { SYSTEM_RULES, type DocumentAIProvider, type ExtractRequest, type ExtractResponse } from "./provider";
import { RateLimiter, sharedLimiter } from "./rate-limit";

export type Thinking = "minimal" | "low" | "medium" | "high";

/**
 * Gemini Flash adapter. Server-only: the API key never reaches the browser.
 *
 * Speed (Section 8 target: whole run < 30 s):
 *  - thinking is "minimal" by default: reading a document is transcription, not reasoning;
 *  - digital PDFs arrive as their text layer (see tasks.ts), photos/scans as small JPEGs.
 *
 * Rate limits: free-tier quotas are per model (e.g. 5 requests/min). A shared per-model limiter
 * spreads requests over the model list and waits only when every model's window is full.
 *
 * Model fallback: when a model is overloaded (503), rate-limited (429) or too slow (timeout) we
 * try the next model. Any other error (bad request, auth) is thrown immediately.
 */
export class GeminiProvider implements DocumentAIProvider {
  readonly name = "gemini";
  readonly model: string;
  private readonly models: string[];
  private readonly thinking: Thinking;
  private readonly limiter: RateLimiter;
  private client: GoogleGenAI;

  constructor(opts: { apiKey: string; model?: string; fallbackModels?: string[]; thinking?: Thinking; rpm?: number; limiter?: RateLimiter }) {
    this.client = new GoogleGenAI({ apiKey: opts.apiKey });
    this.model = opts.model ?? "gemini-3.8-flash";
    this.models = [this.model, ...(opts.fallbackModels ?? DEFAULT_FALLBACKS).filter((m) => m && m !== this.model)];
    this.thinking = opts.thinking ?? "minimal";
    this.limiter = opts.limiter ?? sharedLimiter(opts.rpm ?? 5);
  }

  async extract(req: ExtractRequest): Promise<ExtractResponse> {
    let capacityError: unknown; // overloaded / timed out: worth retrying soon
    let quotaError: unknown; // 429: this model's quota is used up
    let lastError: unknown;
    const tried = new Set<string>();
    const fallbacks: string[] = [];

    while (tried.size < this.models.length) {
      const left = req.deadline ? req.deadline - Date.now() : Infinity;
      if (left < MIN_CALL_MS) break;
      const untried = this.limiter.available(this.models.filter((m) => !tried.has(m)));
      if (!untried.length) {
        lastError ??= Object.assign(new Error("Every model's daily free-tier quota is used up"), { status: 429 });
        break;
      }
      // First untried model with room in its per-minute window; otherwise wait for the earliest slot.
      const model = this.limiter.acquire(untried);
      if (!model) {
        const wait = this.limiter.waitMs(untried);
        if (wait > left - MIN_CALL_MS) {
          lastError ??= Object.assign(new Error(`Local rate limit: every model's per-minute quota is used (next slot in ${Math.ceil(wait / 1000)} s)`), { status: 429 });
          break;
        }
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      tried.add(model);
      const timeoutMs = Math.min(req.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS, left);
      try {
        const res = await this.call(model, req, timeoutMs);
        return fallbacks.length ? { ...res, fallbacks } : res;
      } catch (e) {
        lastError = isTimeout(e) ? new AITimeoutError(`${model} did not answer within ${Math.round(timeoutMs / 1000)} s`) : e;
        fallbacks.push(`${model}: ${shortReason(lastError)}`);
        if (isRateLimited(lastError)) this.limiter.saturate(model, retryDelayMs(lastError)); // the provider says this model's quota is used up
        if (isRateLimited(lastError)) quotaError ??= lastError;
        else if (isCapacityError(lastError)) capacityError ??= lastError;
        // Capacity problems, or a fallback model this account cannot use (404): try the next model.
        else if (!(model !== this.model && isModelUnavailable(e))) throw e;
      }
    }
    // Prefer a transient error (overloaded/slow) so the caller retries soon; quota errors carry long waits.
    throw capacityError ?? quotaError ?? lastError ?? new AITimeoutError("Time limit for this document reached before any model answered");
  }

  private thinkingConfig(model: string) {
    if (model.startsWith("gemini-2.5")) return { thinkingBudget: this.thinking === "minimal" ? 0 : 512 };
    const level = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH }[this.thinking];
    return { thinkingLevel: level };
  }

  private async call(model: string, req: ExtractRequest, timeoutMs: number): Promise<ExtractResponse> {
    const started = Date.now();
    const doc = req.document;
    const parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] = [
      doc.text !== undefined
        ? // No slot name here: the model must classify the document on its own merits (Assumption 15, E9).
          { text: `<document kind="pdf-text-layer">\n${doc.text}\n</document>` }
        : { inlineData: { mimeType: doc.mimeType, data: Buffer.from(doc.bytes!).toString("base64") } },
      { text: req.instruction },
    ];
    if (req.feedback) parts.push({ text: req.feedback });

    const generate = (thinkingConfig: Record<string, unknown> | undefined) =>
      this.client.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction: SYSTEM_RULES,
          responseMimeType: "application/json",
          responseJsonSchema: req.jsonSchema,
          temperature: 0,
          ...(thinkingConfig ? { thinkingConfig } : {}),
          abortSignal: AbortSignal.timeout(timeoutMs),
        },
      });

    let res;
    try {
      res = await generate(this.thinkingConfig(model));
    } catch (e) {
      // A model that doesn't accept this thinking setting: use the model's default instead.
      if ((e as { status?: number })?.status === 400 && /thinking/i.test(String((e as Error)?.message))) res = await generate(undefined);
      else throw e;
    }

    return {
      text: res.text ?? "",
      model,
      latencyMs: Date.now() - started,
      usage: {
        inputTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
        thinkingTokens: res.usageMetadata?.thoughtsTokenCount,
      },
    };
  }
}

/**
 * Fallback chain. Free-tier quotas (per minute AND per day — 20 requests/day on some models) are
 * per model, so a longer chain of comparable Flash models keeps the demo running when one model
 * is busy or out of quota. Override with GEMINI_FALLBACK_MODELS.
 */
export const DEFAULT_FALLBACKS = ["gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest"];

const DEFAULT_CALL_TIMEOUT_MS = 20_000;
/** Don't start a model call with less time than this left before the deadline. */
const MIN_CALL_MS = 5_000;

export class AITimeoutError extends Error {
  readonly status = 504;
  constructor(message: string) {
    super(message);
    this.name = "AITimeoutError";
  }
}

function isTimeout(e: unknown) {
  const name = (e as { name?: string })?.name;
  const msg = e instanceof Error ? e.message : String(e);
  return name === "TimeoutError" || name === "AbortError" || /operation was aborted|timed? ?out/i.test(msg);
}

function shortReason(e: unknown) {
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  if (/per day/i.test(msg)) return "daily quota used up";
  if (status === 429 || /RESOURCE_EXHAUSTED/.test(msg)) return "rate limited";
  if (status === 503 || /high demand|overloaded|UNAVAILABLE/i.test(msg)) return "overloaded";
  if (e instanceof AITimeoutError) return "too slow";
  return msg.slice(0, 80);
}

/** "Please retry in 16h25m51.6s" / RetryInfo "59151s" → ms. */
export function retryDelayMs(e: unknown): number | undefined {
  const msg = e instanceof Error ? e.message : String(e);
  const info = msg.match(/"retryDelay"\s*:\s*"([\d.]+)s"/);
  if (info) return Math.ceil(Number(info[1]) * 1000);
  const m = msg.match(/retry in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i);
  if (m) return Math.ceil(((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3])) * 1000);
  return undefined;
}

function isRateLimited(e: unknown) {
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  return status === 429 || /\b429\b|RESOURCE_EXHAUSTED/.test(msg);
}

export function isCapacityError(e: unknown) {
  if (e instanceof AITimeoutError) return true;
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  return status === 429 || status === 503 || /\b(429|503)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded|high demand/i.test(msg);
}

function isModelUnavailable(e: unknown) {
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  return status === 404 || /\b404\b|NOT_FOUND|no longer available/i.test(msg);
}
