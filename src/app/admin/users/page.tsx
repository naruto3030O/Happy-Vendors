import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/dashboard/widgets";
import { openCases } from "@/lib/review/assign";
import { setOutOfOfficeAction, setRoleAction } from "../actions";
import { CreateStaffForm } from "./create-staff";

/** Users (Section 3): staff roles, availability, workload; suppliers listed read-only. Every change audited. */
export default async function UsersPage() {
  const me = await requireRole(["admin"], "/admin/users");
  const supabase = await createClient();
  const [{ data: people }, cases] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, role, is_out_of_office").order("role").order("full_name"),
    openCases(supabase),
  ]);
  const staff = (people ?? []).filter((p) => p.role !== "vendor");
  const vendors = (people ?? []).filter((p) => p.role === "vendor");
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
      <Panel title="Staff">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 pr-2 font-medium">Name</th>
                <th className="py-1 pr-2 font-medium">Email</th>
                <th className="py-1 pr-2 font-medium">Role</th>
                <th className="py-1 pr-2 font-medium">Open cases</th>
                <th className="py-1 font-medium">Availability</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((p) => (
                <tr key={p.id} className="border-t align-middle">
                  <td className="py-2 pr-2">
                    {p.full_name ?? "—"}
                    {p.id === me.id ? " (you)" : ""}
                  </td>
                  <td className="py-2 pr-2">{p.email}</td>
                  <td className="py-2 pr-2">
                    <form action={setRoleAction} className="flex items-center gap-1">
                      <input type="hidden" name="id" value={p.id} />
                      <select name="role" defaultValue={p.role} aria-label={`Role for ${p.full_name ?? p.email}`} className="h-8 rounded-md border bg-transparent px-1">
                        <option value="reviewer">Reviewer</option>
                        <option value="admin">Admin</option>
                      </select>
                      <Button type="submit" size="sm" variant="outline">Save</Button>
                    </form>
                  </td>
                  <td className="py-2 pr-2">{cases.filter((c) => c.assignedTo === p.id).length}</td>
                  <td className="py-2">
                    <form action={setOutOfOfficeAction} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="out" value={p.is_out_of_office ? "0" : "1"} />
                      <span>{p.is_out_of_office ? "Out of office" : "Available"}</span>
                      <Button type="submit" size="sm" variant="outline">{p.is_out_of_office ? "Mark available" : "Mark out of office"}</Button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Marking someone out of office moves their open cases to the least-loaded available reviewer at once. The last admin can&apos;t be demoted.</p>
      </Panel>
      <Panel title="Add a staff member">
        <CreateStaffForm />
      </Panel>
      <Panel title={`Suppliers (${vendors.length})`}>
        <p className="mb-2 text-xs text-muted-foreground">Supplier accounts are created by email sign-in and are always suppliers.</p>
        <ul className="grid gap-1 text-sm">
          {vendors.map((v) => (
            <li key={v.id}>
              {v.full_name ?? "—"} · {v.email}
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
