/**
 * Admin settings (session policy, demo mode) for the proxy and server pages, cached for 30 s per
 * server instance so the proxy doesn't hit the database on every request.
 *
 * Deliberately not "server-only": the Next.js proxy can't import that package. It is still only
 * ever imported by server code (proxy, server components, server actions).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { retryingFetch } from "@/lib/supabase/retry-fetch";
import { parseSettings, type AppSettings } from "./settings";

const TTL_MS = 30_000;
let cached: { at: number; value: AppSettings } | null = null;
let client: SupabaseClient | null = null;

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: retryingFetch() } });
  return client;
}

export async function getAppSettings(): Promise<AppSettings> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const db = serviceClient();
  if (!db) return parseSettings([]);
  const { data, error } = await db.from("settings").select("key, value").in("key", ["session_policy", "demo_mode"]);
  // On a database error keep the last known policy rather than silently dropping to defaults.
  if (error) return cached?.value ?? parseSettings([]);
  cached = { at: Date.now(), value: parseSettings(data) };
  return cached.value;
}

/** For tests and after an admin edits settings. */
export function clearSettingsCache() {
  cached = null;
}
