import "server-only";

import { createClient } from "@supabase/supabase-js";
import { supabasePublicEnv } from "@/lib/env";
import { retryingFetch } from "./retry-fetch";

/**
 * Service-role client: BYPASSES RLS. Server-only (pipeline, cron, seed).
 * Never import from a Client Component; never pass user input straight into it
 * without an explicit authorization check first.
 */
export function createAdminClient() {
  const { url } = supabasePublicEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY in .env.local");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: retryingFetch() }, // a dropped connection mid-run is retried, not fatal
  });
}
