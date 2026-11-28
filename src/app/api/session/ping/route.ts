import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";

/**
 * Keep-alive for the idle timer. The proxy has already applied the session policy and refreshed
 * the hv_seen cookie by the time this runs; we only report whether the session is still alive.
 */
export async function GET() {
  const profile = await getCurrentProfile();
  return new NextResponse(null, { status: profile ? 204 : 401, headers: { "cache-control": "no-store" } });
}
