/**
 * Link base for emails sent while handling a request (A1: magic links opened localhost).
 * Uses the request's own origin when it is one of ours; outside a request (pipeline, cron) it
 * falls back to siteUrl()'s configured / Vercel production URL.
 */
import { originFromHeaders, siteUrl } from "@/lib/env";

export async function requestOrigin(): Promise<string | null> {
  try {
    const { headers } = await import("next/headers");
    return originFromHeaders(await headers());
  } catch {
    return null; // not inside a request (background job or test)
  }
}

export async function linkBase(): Promise<string> {
  return siteUrl(await requestOrigin());
}
