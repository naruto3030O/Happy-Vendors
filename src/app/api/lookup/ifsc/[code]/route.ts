import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { lookupIfsc } from "@/lib/pipeline/lookups";
import { validateIfsc } from "@/lib/validators";

/** IFSC → bank + branch for the Bank step (signed-in users only). Same lookup the pipeline uses. */
export async function GET(_req: Request, ctx: RouteContext<"/api/lookup/ifsc/[code]">) {
  if (!(await getCurrentProfile())) return NextResponse.json({ status: "unauthorised" }, { status: 401 });
  const { code } = await ctx.params;
  const v = validateIfsc(code);
  if (!v.ok) return NextResponse.json({ status: "invalid", message: v.message });
  const r = await lookupIfsc(v.details.normalized);
  if (r.status === "found") return NextResponse.json({ status: "found", bank: r.info.bank, branch: r.info.branch, city: r.info.city ?? null });
  return NextResponse.json({ status: r.status });
}
