import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default async function ReviewerHome() {
  const supabase = await createClient();
  // RLS: staff can read all vendor data.
  const { count } = await supabase.from("vendors").select("id", { count: "exact", head: true });

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Review queue</h1>
        <p className="text-muted-foreground">Reviewer workspace</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Vendors on file</CardTitle>
          <CardDescription>{count ?? 0} vendor application(s) visible to you.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          The priority queue, live run view and case view arrive in Phases 4 and 7.
        </CardContent>
      </Card>
    </div>
  );
}
