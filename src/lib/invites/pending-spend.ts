import "server-only";

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export const loadPendingSpend = cache(async () => {
  const db = await createClient();
  const { data, count } = await db.from("vendor_invites")
    .select("company_name, expected_annual_spend_inr", { count: "exact" })
    .eq("spend_status", "unverified")
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(3);
  return { items: data ?? [], count: count ?? 0 };
});
