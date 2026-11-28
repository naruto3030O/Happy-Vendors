import { Button } from "@/components/ui/button";
import { demoSignIn } from "@/app/actions/auth";

/** One-click demo accounts. Rendered only while the admin's demo mode is on (checked again in the action). */
export function DemoPanel({ roles, next }: { roles: ("vendor" | "requester" | "reviewer" | "admin")[]; next?: string }) {
  const label = { vendor: "Demo supplier (Vikram Vendor)", requester: "Demo requester (Rohan Requester)", reviewer: "Demo reviewer (Priya Reviewer)", admin: "Demo admin (Asha Admin)" };
  return (
    <section aria-labelledby="demo-h" className="rounded-lg border border-dashed border-amber-600/60 bg-amber-500/5 p-4">
      <h2 id="demo-h" className="text-sm font-semibold">Demo accounts</h2>
      <p className="mt-1 text-xs text-muted-foreground">Demo mode is on, so these seeded accounts open with one click and no email. Turn demo mode off for real use.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {roles.map((r) => (
          <form key={r} action={demoSignIn}>
            <input type="hidden" name="role" value={r} />
            {next && <input type="hidden" name="next" value={next} />}
            <Button type="submit" variant="outline" size="sm">{label[r]}</Button>
          </form>
        ))}
      </div>
    </section>
  );
}
