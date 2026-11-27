import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

/** Plain run history (Phase 3). The styled dashboard with filters and metrics is Phase 4. */
export default async function RunsPage() {
  const supabase = await createClient();
  const { data: runs, error } = await supabase
    .from("runs")
    .select("id, status, decision, trigger, duration_ms, created_at, submissions!inner(version, vendors!inner(legal_name, gstin, status, priority_score))")
    .order("created_at", { ascending: false })
    .limit(50);
  const anyRunning = runs?.some((r) => r.status === "running" || r.status === "queued");

  return (
    <div className="grid gap-4">
      {anyRunning && <meta httpEquiv="refresh" content="3" />}
      <h1 className="text-2xl font-semibold">Runs</h1>
      {error && <p className="text-destructive">⚠ {error.message}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b text-muted-foreground">
            <tr>
              <th className="py-2 pr-4">Started</th>
              <th className="pr-4">Vendor</th>
              <th className="pr-4">Run</th>
              <th className="pr-4">Decision</th>
              <th className="pr-4">Priority</th>
              <th className="pr-4">Duration</th>
            </tr>
          </thead>
          <tbody>
            {(runs ?? []).map((r) => {
              const s = r.submissions as unknown as { version: number; vendors: { legal_name: string; gstin: string; priority_score: number } };
              return (
                <tr key={r.id} className="border-b">
                  <td className="py-2 pr-4 whitespace-nowrap">{new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
                  <td className="pr-4">
                    <Link href={`/reviewer/runs/${r.id}`} className="underline">
                      {s.vendors.legal_name}
                    </Link>{" "}
                    <span className="font-mono text-xs text-muted-foreground">{s.vendors.gstin}</span>
                  </td>
                  <td className="pr-4">
                    {r.status} · v{s.version} · {r.trigger}
                  </td>
                  <td className="pr-4">{r.decision ?? "—"}</td>
                  <td className="pr-4">{s.vendors.priority_score}</td>
                  <td className="pr-4">{r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)} s` : "—"}</td>
                </tr>
              );
            })}
            {!runs?.length && (
              <tr>
                <td colSpan={6} className="py-6 text-muted-foreground">
                  No runs yet. Try <code>npm run run:fixture F1</code> or submit from the vendor portal.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
