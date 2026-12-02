/** A1: emailed links use the live origin, never localhost in production. */
import { describe, expect, it } from "vitest";
import { originFromHeaders, siteUrl } from "../env";

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });
const LIVE = "https://happy-vendors-three.vercel.app";
// What Vercel sets, plus the mistake that caused A1: the local value copied into Vercel.
const vercel = { VERCEL: "1", VERCEL_PROJECT_PRODUCTION_URL: "happy-vendors-three.vercel.app", VERCEL_URL: "happy-vendors-abc123.vercel.app", NEXT_PUBLIC_SITE_URL: "http://localhost:3000" };

describe("link origin", () => {
  it("is the request's origin", () => {
    const origin = originFromHeaders(headers({ "x-forwarded-host": "happy-vendors-three.vercel.app", "x-forwarded-proto": "https" }));
    expect(origin).toBe(LIVE);
    expect(siteUrl(origin, vercel)).toBe(LIVE);
    expect(siteUrl(originFromHeaders(headers({ host: "localhost:3000" })), {})).toBe("http://localhost:3000");
  });

  it("never localhost on Vercel, even when the env var says so", () => {
    expect(siteUrl(null, vercel)).toBe(LIVE); // background job: no request
    expect(siteUrl("http://localhost:3000", vercel)).toBe(LIVE);
  });

  it("ignores a forged Host header (links carry one-time tokens)", () => {
    expect(siteUrl(originFromHeaders(headers({ host: "evil.example" })), vercel)).toBe(LIVE);
    expect(siteUrl("https://evil.example", { NEXT_PUBLIC_SITE_URL: LIVE })).toBe(LIVE);
  });

  it("uses the configured site URL, then localhost only for local development", () => {
    expect(siteUrl(null, { NEXT_PUBLIC_SITE_URL: `${LIVE}/` })).toBe(LIVE);
    expect(siteUrl(null, {})).toBe("http://localhost:3000");
  });
});
