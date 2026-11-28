import { describe, expect, it } from "vitest";
import { retryingFetch } from "./retry-fetch";

const ok = new Response("{}", { status: 200 });
const dropped = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });

describe("retryingFetch", () => {
  it("retries a dropped connection and returns the eventual response", async () => {
    let n = 0;
    const f = retryingFetch({ baseDelayMs: 1, fetchImpl: (async () => (++n < 3 ? Promise.reject(dropped()) : ok)) as typeof fetch });
    expect((await f("https://x")).status).toBe(200);
    expect(n).toBe(3);
  });
  it("never retries an HTTP error response or a non-network error", async () => {
    let n = 0;
    const f = retryingFetch({ baseDelayMs: 1, fetchImpl: (async () => (n++, new Response("no", { status: 500 }))) as typeof fetch });
    expect((await f("https://x")).status).toBe(500);
    expect(n).toBe(1);
    const g = retryingFetch({ baseDelayMs: 1, fetchImpl: (async () => Promise.reject(new Error("bad request body"))) as typeof fetch });
    await expect(g("https://x")).rejects.toThrow("bad request body");
  });
  it("gives up after the last attempt", async () => {
    let n = 0;
    const f = retryingFetch({ attempts: 3, baseDelayMs: 1, fetchImpl: (async () => (n++, Promise.reject(dropped()))) as typeof fetch });
    await expect(f("https://x")).rejects.toThrow("fetch failed");
    expect(n).toBe(3);
  });
});
