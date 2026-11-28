import { requireRole } from "@/lib/auth/session";
import { getAppSettings } from "@/lib/config/settings-cache";
import { nowMs } from "@/lib/time";
import { openCases } from "@/lib/review/assign";
import { supabaseAuthAdmin } from "@/lib/staff/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { Banner } from "@/components/auth/banners";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/dashboard/widgets";
import { cancelStaffInviteAction, deactivateStaffAction, reactivateStaffAction, resendStaffInviteAction, setOutOfOfficeAction, setRoleAction } from "../actions";
import { InviteStaffForm } from "./invite-staff";

const ist = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "never");

/**
 * Users (Section 3, Phase 7.5): staff are invited, never self-registered. Status Invited / Active /
 * Deactivated with last sign-in; role and availability changes; deactivate ends every session at once.
 */
export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  const me = await requireRole(["admin"], "/admin/users");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const supabase = await createClient();
  const admin = createAdminClient();
  const [{ data: people }, cases, { data: invites }, lastSignIns, settings] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, role, status, is_out_of_office, deactivated_at").order("role").order("full_name"),
    openCases(supabase),
    // auth_tokens is service-role only (one-time links); the admin sees who is invited, never the link.
    admin.from("auth_tokens").select("id, email, role, full_name, expires_at, created_at").eq("kind", "staff_invite").is("used_at", null).is("cancelled_at", null).order("created_at", { ascending: false }),
    supabaseAuthAdmin(admin).lastSignIns(),
    getAppSettings(),
  ]);
  const staff = (people ?? []).filter((p) => p.role !== "vendor");
  const vendors = (people ?? []).filter((p) => p.role === "vendor");
  const now = nowMs();

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
      {str("error") && <Banner tone="error">{str("error")}</Banner>}
      {str("done") && <Banner tone="info">{str("done")}</Banner>}
      {str("resent") && <Banner tone="info">A fresh invite link was sent; the old one no longer works.</Banner>}
      {str("demo_link") && (
        <div className="rounded-md border border-dashed border-amber-600/60 bg-amber-500/5 p-2 text-sm">
          <p>Demo mode — new invite link:</p>
          <Input readOnly value={str("demo_link")} aria-label="New staff invite link" />
        </div>
      )}

      <Panel title="Invite staff">
        <InviteStaffForm domain={settings.session_policy.allowed_staff_email_domain} />
      </Panel>

      <Panel title={`Staff (${staff.length} accounts, ${invites?.length ?? 0} invited)`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 pr-2 font-medium">Name</th>
                <th className="py-1 pr-2 font-medium">Status</th>
                <th className="py-1 pr-2 font-medium">Role</th>
                <th className="py-1 pr-2 font-medium">Last sign-in (IST)</th>
                <th className="py-1 pr-2 font-medium">Open cases</th>
                <th className="py-1 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(invites ?? []).map((i) => {
                const expired = new Date(i.expires_at).getTime() < now;
                return (
                  <tr key={i.id} className="border-t align-middle">
                    <td className="py-2 pr-2">{i.full_name ?? "—"}<span className="block text-xs text-muted-foreground">{i.email}</span></td>
                    <td className="py-2 pr-2">{expired ? <span className="text-amber-700">Invite expired</span> : <>Invited<span className="block text-xs text-muted-foreground">until {ist(i.expires_at)}</span></>}</td>
                    <td className="py-2 pr-2 capitalize">{i.role}</td>
                    <td className="py-2 pr-2 text-muted-foreground">—</td>
                    <td className="py-2 pr-2">—</td>
                    <td className="py-2">
                      <div className="flex gap-2">
                        <form action={resendStaffInviteAction}><input type="hidden" name="id" value={i.id} /><Button size="sm" variant="outline" type="submit">Resend</Button></form>
                        <form action={cancelStaffInviteAction}><input type="hidden" name="id" value={i.id} /><Button size="sm" variant="ghost" type="submit">Cancel</Button></form>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {staff.map((p) => {
                const off = p.status === "deactivated";
                return (
                  <tr key={p.id} className={`border-t align-middle ${off ? "text-muted-foreground" : ""}`}>
                    <td className="py-2 pr-2">
                      {p.full_name ?? "—"}
                      {p.id === me.id ? " (you)" : ""}
                      <span className="block text-xs text-muted-foreground">{p.email}</span>
                    </td>
                    <td className="py-2 pr-2">{off ? <>Deactivated<span className="block text-xs">{ist(p.deactivated_at)}</span></> : p.is_out_of_office ? "Active · out of office" : "Active"}</td>
                    <td className="py-2 pr-2">
                      {off ? (
                        <span className="capitalize">{p.role}</span>
                      ) : (
                        <form action={setRoleAction} className="flex items-center gap-1">
                          <input type="hidden" name="id" value={p.id} />
                          <select name="role" defaultValue={p.role} aria-label={`Role for ${p.full_name ?? p.email}`} className="h-8 rounded-md border bg-transparent px-1">
                            <option value="requester">Requester</option>
                            <option value="reviewer">Reviewer</option>
                            <option value="admin">Admin</option>
                          </select>
                          <Button type="submit" size="sm" variant="outline">Save</Button>
                        </form>
                      )}
                    </td>
                    <td className="py-2 pr-2">{ist(lastSignIns.get(p.id))}</td>
                    <td className="py-2 pr-2">{cases.filter((c) => c.assignedTo === p.id).length}</td>
                    <td className="py-2">
                      {off ? (
                        <form action={reactivateStaffAction}><input type="hidden" name="id" value={p.id} /><Button size="sm" variant="outline" type="submit">Reactivate</Button></form>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {p.role !== "requester" && (
                            <form action={setOutOfOfficeAction}>
                              <input type="hidden" name="id" value={p.id} />
                              <input type="hidden" name="out" value={p.is_out_of_office ? "0" : "1"} />
                              <Button type="submit" size="sm" variant="outline">{p.is_out_of_office ? "Mark available" : "Out of office"}</Button>
                            </form>
                          )}
                          {p.id !== me.id && (
                            <form action={deactivateStaffAction}><input type="hidden" name="id" value={p.id} /><Button type="submit" size="sm" variant="ghost" className="text-destructive">Deactivate</Button></form>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Deactivate ends every session at once, blocks sign-in and moves open cases to the least-loaded reviewer. The person&apos;s history stays in the audit log. The last admin can&apos;t be deactivated or demoted.</p>
      </Panel>

      <Panel title={`Suppliers (${vendors.length})`}>
        <p className="mb-2 text-xs text-muted-foreground">Supplier accounts are created by email sign-in and are always suppliers.</p>
        <ul className="grid gap-1 text-sm">
          {vendors.map((v) => (
            <li key={v.id}>{v.full_name ?? "—"} · {v.email}</li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
