import { getCurrentProfile } from "@/lib/auth/session";
import { loadVendorRun } from "@/lib/vendor/run-history";

export async function GET(_request: Request, { params }: RouteContext<"/api/vendor/runs/[id]">) {
  const headers = { "Cache-Control": "private, no-store" };
  const profile = await getCurrentProfile();
  if (profile?.role !== "vendor") return new Response(null, { status: 401, headers });

  try {
    const { id } = await params;
    const snapshot = await loadVendorRun(id, profile.id);
    if (!snapshot) return new Response(null, { status: 404, headers });
    return Response.json({ run: snapshot.run, stages: snapshot.stages }, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
