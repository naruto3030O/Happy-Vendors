/**
 * Per-model sliding-window limiter (requests per minute). Free-tier Gemini quotas are per model
 * (e.g. 5 requests/min), so a 4-document run fits in one model's window and later runs either use
 * another model's window or wait for a slot — instead of hitting 429s and burning retries.
 *
 * In-process only: the Next.js server and a CLI each have their own limiter.
 */
export class RateLimiter {
  private readonly windows = new Map<string, number[]>();
  /** Models whose quota is exhausted until a given time (e.g. the free tier's daily limit). */
  private readonly blockedUntil = new Map<string, number>();

  constructor(
    readonly rpm: number,
    private readonly now: () => number = Date.now,
    private readonly windowMs = 60_000,
  ) {}

  private recent(model: string) {
    const t = this.now();
    const w = (this.windows.get(model) ?? []).filter((x) => t - x < this.windowMs);
    this.windows.set(model, w);
    return w;
  }

  /** Reserve a slot on the first model (in order) that has one. Returns the model, or null if all are full. */
  acquire(models: string[]): string | null {
    for (const m of models) {
      if (this.isBlocked(m)) continue;
      const w = this.recent(m);
      if (w.length < this.rpm) {
        w.push(this.now());
        return m;
      }
    }
    return null;
  }

  /** How long until any of `models` has a free slot. */
  waitMs(models: string[]): number {
    const t = this.now();
    let best = Infinity;
    for (const m of models) {
      if (this.isBlocked(m)) continue;
      const w = this.recent(m);
      if (w.length < this.rpm) return 0;
      best = Math.min(best, w[0] + this.windowMs - t);
    }
    return Math.max(0, best);
  }

  /**
   * The provider returned 429. Short waits (per-minute quota): treat this model's window as full
   * for a minute. Long waits (daily quota): skip the model until it resets.
   */
  saturate(model: string, retryAfterMs?: number) {
    const t = this.now();
    if (retryAfterMs !== undefined && retryAfterMs > this.windowMs) this.blockedUntil.set(model, t + retryAfterMs);
    else this.windows.set(model, Array.from({ length: this.rpm }, () => t));
  }

  isBlocked(model: string) {
    const until = this.blockedUntil.get(model);
    if (until === undefined) return false;
    if (this.now() >= until) {
      this.blockedUntil.delete(model);
      return false;
    }
    return true;
  }

  /** Models usable at all right now (not blocked by a daily quota). */
  available(models: string[]) {
    return models.filter((m) => !this.isBlocked(m));
  }

  /** Requests made in the current window, per model (for logs). */
  usage(): Record<string, number> {
    return Object.fromEntries([...this.windows.keys()].map((m) => [m, this.recent(m).length]));
  }
}

const limiters = new Map<number, RateLimiter>();

/** One limiter per process (per rpm), shared by every provider instance and every run. */
export function sharedLimiter(rpm: number): RateLimiter {
  let l = limiters.get(rpm);
  if (!l) limiters.set(rpm, (l = new RateLimiter(rpm)));
  return l;
}
