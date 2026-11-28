import { NextResponse, type NextRequest } from "next/server";
import { slaSweep } from "@/lib/review/sla";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/**
 * Section 7.1 SLA job, every 15 minutes (vercel.json, or Supabase pg_cron / any scheduler calling
 * this URL). Protected by CRON_SECRET: Vercel Cron sends "Authorization: Bearer <CRON_SECRET>".
 * Admins can also run it on demand from the admin dashboard.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }
  const report = await slaSweep(createAdminClient());
  return NextResponse.json({ ok: true, at: new Date().toISOString(), report });
}
