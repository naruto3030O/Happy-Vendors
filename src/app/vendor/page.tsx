import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default async function VendorHome() {
  const profile = await getCurrentProfile();
  const supabase = await createClient();
  // RLS: a vendor only ever gets back their own rows.
  const { count } = await supabase.from("vendors").select("id", { count: "exact", head: true });

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome{profile?.fullName ? `, ${profile.fullName}` : ""}</h1>
        <p className="text-muted-foreground">Vendor portal</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Your application</CardTitle>
          <CardDescription>
            {count ? `You have ${count} application on file.` : "You haven’t started an application yet."}
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          The application wizard (Company → Tax → Bank → Documents → Review) arrives in Phase 6.
        </CardContent>
      </Card>
    </div>
  );
}
