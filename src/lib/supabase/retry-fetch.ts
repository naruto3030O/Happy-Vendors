/**
 * fetch with retries for dropped connections (Section 17: make the demo unbreakable).
 *
 * Retries ONLY when no HTTP response arrived at all (Node's "TypeError: fetch failed", ECONNRESET,
 * socket hang-ups) — never on an HTTP error status, which is a real answer the caller must see.
 * Used by the service-role client, so one network blip doesn't abort a whole pipeline run.
 */
const TRANSIENT = /fetch failed|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|socket hang up|other side closed|UND_ERR/i;

export function isTransientNetworkError(e: unknown): boolean {
  if ((e as { name?: string })?.name === "AbortError") return false; // the caller's own timeout
  const cause = (e as { cause?: { code?: string; message?: string } })?.cause;
  const text = `${e instanceof Error ? e.message : String(e)} ${cause?.code ?? ""} ${cause?.message ?? ""}`;
  return TRANSIENT.test(text);
}

export function retryingFetch(opts: { attempts?: number; baseDelayMs?: number; fetchImpl?: typeof fetch } = {}): typeof fetch {
  const attempts = opts.attempts ?? 4;
  const base = opts.baseDelayMs ?? 400;
  const f = opts.fetchImpl ?? fetch;
  return async (input, init) => {
    for (let i = 1; ; i++) {
      try {
        return await f(input, init);
      } catch (e) {
        if (i >= attempts || !isTransientNetworkError(e)) throw e;
        await new Promise((r) => setTimeout(r, base * 2 ** (i - 1)));
      }
    }
  };
}
