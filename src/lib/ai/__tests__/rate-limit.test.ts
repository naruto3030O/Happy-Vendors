import { describe, expect, it } from "vitest";
import { RateLimiter } from "../rate-limit";
import { retryDelayMs } from "../gemini";

describe("RateLimiter (free tier: 5 requests/min per model)", () => {
  it("fills one model's window, then spills to the next, then reports the wait", () => {
    let t = 0;
    const l = new RateLimiter(5, () => t);
    const models = ["a", "b"];
    const got = Array.from({ length: 10 }, () => l.acquire(models));
    expect(got).toEqual(["a", "a", "a", "a", "a", "b", "b", "b", "b", "b"]);
    expect(l.acquire(models)).toBeNull();
    t = 20_000;
    expect(l.waitMs(models)).toBe(40_000);
    t = 60_000;
    expect(l.acquire(models)).toBe("a");
  });

  it("a per-minute 429 fills the window; a daily 429 blocks the model until reset", () => {
    let t = 0;
    const l = new RateLimiter(5, () => t);
    l.saturate("a", 30_000);
    expect(l.acquire(["a", "b"])).toBe("b");
    t = 61_000;
    expect(l.acquire(["a"])).toBe("a");
    l.saturate("a", 16 * 3_600_000);
    expect(l.available(["a", "b"])).toEqual(["b"]);
    t += 16 * 3_600_000;
    expect(l.available(["a", "b"])).toEqual(["a", "b"]);
  });

  it("parses Gemini's retry hints", () => {
    expect(retryDelayMs(new Error('... "retryDelay":"59151s" ...'))).toBe(59_151_000);
    expect(retryDelayMs(new Error("Please retry in 16h25m51.6s."))).toBe(Math.ceil((16 * 3600 + 25 * 60 + 51.6) * 1000));
    expect(retryDelayMs(new Error("Please retry in 32.4s"))).toBe(32_400);
    expect(retryDelayMs(new Error("overloaded"))).toBeUndefined();
  });
});
