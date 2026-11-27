import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default async function AdminHome() {
  const supabase = await createClient();
  const [{ data: profiles }, { data: rules }, { data: checklist }, { data: settings }] = await Promise.all([
    supabase.from("profiles").select("role"),
    supabase.from("rules_config").select("version").eq("is_active", true).maybeSingle(),
    supabase.from("checklist_config").select("version, items").eq("is_active", true).maybeSingle(),
    supabase.from("settings").select("key, value").order("key"),
  ]);

  const byRole = (profiles ?? []).reduce<Record<string, number>>((acc, p) => {
    acc[p.role] = (acc[p.role] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Admin console</h1>
        <p className="text-muted-foreground">Foundation check: data below is read live through RLS as an admin.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Users</CardTitle>
            <CardDescription>Accounts by role</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="text-sm">
              {["vendor", "reviewer", "admin"].map((r) => (
                <li key={r} className="flex justify-between capitalize"><span>{r}</span><span>{byRole[r] ?? 0}</span></li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Active config</CardTitle>
            <CardDescription>Rules and checklist versions</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            <p>Rules: {rules ? `v${rules.version}` : "not seeded"}</p>
            <p>Checklist: {checklist ? `v${checklist.version} · ${(checklist.items as unknown[]).length} items` : "not seeded"}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Settings</CardTitle>
            <CardDescription>Autonomy, session policy, SLA</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="text-sm">
              {(settings ?? []).map((s) => (
                <li key={s.key} className="truncate"><span className="font-medium">{s.key}</span>: <code className="text-xs">{JSON.stringify(s.value)}</code></li>
              ))}
              {!settings?.length && <li className="text-muted-foreground">not seeded</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
