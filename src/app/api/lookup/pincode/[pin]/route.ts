import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { lookupPincode } from "@/lib/vendor/pincode";

export async function GET(_req: Request, ctx: RouteContext<"/api/lookup/pincode/[pin]">) {
  if (!(await getCurrentProfile())) return NextResponse.json({ status: "unauthorised" }, { status: 401 });
  const { pin } = await ctx.params;
  const r = await lookupPincode(pin);
  return NextResponse.json(r ? { status: "found", city: r.city, state: r.state } : { status: "not_found" });
}
