import { z } from "zod";
import { AIUnavailableError, type DocumentAIProvider, type DocumentInput } from "./provider";

export type StructuredResult<T> = {
  data: T;
  attempts: number;
  model: string;
  latencyMs: number;
  usage: { inputTokens: number; outputTokens: number; thinkingTokens: number };
  /** Models that failed before one answered (e.g. "gemini-3.8-flash: daily quota used up"). */
  fallbacks: string[];
};

/**
 * Provider-agnostic structured call (CLAUDE.md Section 17):
 *  - time limit per model call (a slow model falls back to the next one) and one overall
 *    deadline per document, so a slow provider can't stall a run for minutes
 *  - network/timeout/capacity errors → retry with backoff (2 tries) while time is left
 *  - invalid JSON or Zod failure → ONE retry that tells the model what was wrong
 *  - still failing → AIUnavailableError (pipeline turns this into "automated check unavailable")
 * AI output is never trusted unless it passes the Zod schema.
 */
export async function extractStructured<S extends z.ZodType>(
  ai: DocumentAIProvider,
  opts: {
    document: DocumentInput;
    instruction: string;
    schema: S;
    /** Per model call. */
    timeoutMs?: number;
    /** Whole document, across retries and fallback models. */
    totalBudgetMs?: number;
    maxTransportRetries?: number;
  },
): Promise<StructuredResult<z.infer<S>>> {
  const jsonSchema = z.toJSONSchema(opts.schema, { target: "draft-2020-12" }) as Record<string, unknown>;
  delete jsonSchema.$schema;

  // A healthy model answers a text-layer read in a few seconds; a stuck one falls back after 20 s.
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const deadline = Date.now() + (opts.totalBudgetMs ?? 110_000);
  const maxTransportRetries = opts.maxTransportRetries ?? 2;
  let feedback: string | undefined;
  let validationRetries = 0;
  let transportRetries = 0;
  let attempts = 0;
  let totalLatency = 0;
  const usage = { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
  const fallbacks: string[] = [];
  let lastError: unknown;

  while (true) {
    attempts++;
    try {
      const res = await ai.extract({
        document: opts.document,
        instruction: opts.instruction,
        jsonSchema,
        feedback,
        timeoutMs,
        deadline,
      });
      totalLatency += res.latencyMs;
      usage.inputTokens += res.usage?.inputTokens ?? 0;
      usage.outputTokens += res.usage?.outputTokens ?? 0;
      usage.thinkingTokens += res.usage?.thinkingTokens ?? 0;
      fallbacks.push(...(res.fallbacks ?? []));

      let parsed: unknown;
      try {
        parsed = JSON.parse(stripFences(res.text));
      } catch (e) {
        throw new ValidationFailure(`Response was not valid JSON: ${(e as Error).message}`);
      }
      const check = opts.schema.safeParse(parsed);
      if (!check.success) {
        throw new ValidationFailure(
          `Response did not match the schema: ${check.error.issues
            .slice(0, 5)
            .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
            .join("; ")}`,
        );
      }
      return { data: check.data, attempts, model: res.model, latencyMs: totalLatency, usage, fallbacks };
    } catch (e) {
      lastError = e;
      if (e instanceof ValidationFailure) {
        if (validationRetries >= 1) break;
        validationRetries++;
        feedback = `Your previous answer was rejected. ${e.message}. Return corrected JSON that matches the schema exactly.`;
        continue;
      }
      if (transportRetries >= maxTransportRetries || !isRetryable(e)) break;
      transportRetries++;
      // Rate limited (429): wait as long as the provider asks, if that's reasonable; else back off.
      const hinted = retryAfterMs(e);
      if (hinted !== undefined && hinted > MAX_RATE_LIMIT_WAIT_MS) break;
      const wait = hinted ?? 800 * 2 ** (transportRetries - 1);
      // No point waiting if the retry couldn't finish before the deadline.
      if (Date.now() + wait + MIN_USEFUL_ATTEMPT_MS > deadline) break;
      await sleep(wait);
    }
  }
  throw new AIUnavailableError(
    `AI extraction failed for ${opts.document.name} after ${attempts} attempt(s): ${errorMessage(lastError)}`,
    lastError,
  );
}

class ValidationFailure extends Error {}

const MAX_RATE_LIMIT_WAIT_MS = 45_000;
const MIN_USEFUL_ATTEMPT_MS = 10_000;

/** Parse "retry in 32.4s" / RetryInfo.retryDelay "32s" from a 429 error. */
function retryAfterMs(e: unknown): number | undefined {
  const status = (e as { status?: number })?.status;
  const msg = errorMessage(e);
  if (status !== 429 && !/\b429\b|RESOURCE_EXHAUSTED/.test(msg)) return undefined;
  const m = msg.match(/retry in ([\d.]+)s/i) ?? msg.match(/"retryDelay"\s*:\s*"([\d.]+)s"/);
  return m ? Math.ceil(Number(m[1]) * 1000) + 500 : 15_000;
}

function stripFences(s: string) {
  return s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

/** Timeouts, 429, 5xx and network errors are retried; bad request / auth / not-found are config errors. */
function isRetryable(e: unknown) {
  const status = (e as { status?: number })?.status;
  return !(status && [400, 401, 403, 404].includes(status));
}

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
