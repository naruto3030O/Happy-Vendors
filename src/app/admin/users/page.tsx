import { requireRole } from "@/lib/auth/session";
import { Insight } from "@/components/hv/text";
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
import {cancelStaffInviteAction, deactivateStaffAction, reactivateStaffAction, resendStaffInviteAction, setOutOfOfficeAction } from "../actions";
import { InviteStaffForm } from "./invite-staff";
import { RoleSelect } from "./role-select";
import { PageTitle } from "@/components/hv/ui";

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
  const activeAdmins = staff.filter((p) => p.role === "admin" && p.status !== "deactivated").length;
  const vendors = (people ?? []).filter((p) => p.role === "vendor");
  const now = nowMs();

  return (
    <div className="grid gap-8">
      <PageTitle green="users" sub="Invite employees, change their role or availability, and see every supplier account.">Staff and</PageTitle>
      {str("error") && <Banner tone="error">{str("error")}</Banner>}
      {str("done") && <Banner tone="info">{str("done")}</Banner>}
      {str("resent") && <Banner tone="info">A fresh invite link was sent; the old one no longer works.</Banner>}
      {str("demo_link") && (
        <div className="rounded-md hv-gradient p-2 text-sm">
          <p>Demo mode — new invite link:</p>
          <Input readOnly value={str("demo_link")} aria-label="New staff invite link" />
        </div>
      )}

      <Panel title="Invite staff" lead={`A one-time link valid for 48 hours, for a ${settings.session_policy.allowed_staff_email_domain ? `@${settings.session_policy.allowed_staff_email_domain} ` : ""}work email.`}>
        <InviteStaffForm domain={settings.session_policy.allowed_staff_email_domain} />
      </Panel>

      <Panel title="Staff accounts" count={`${staff.length} ${staff.length === 1 ? "account" : "accounts"} · ${invites?.length ?? 0} invited`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56.25rem] text-base">
            <thead className="text-left text-sm font-medium text-soft">
              <tr>
                <th className="py-1 pr-2 font-medium">Name</th>
                <th className="py-1 pr-2 font-medium">Status</th>
                <th className="py-1 pr-2 font-medium">Role</th>
                <th className="py-1 pr-2 font-medium">Last sign-in (IST)</th>
                <th className="py-1 pr-3 text-right font-medium">Open cases</th>
                <th className="py-1 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(invites ?? []).map((i) => {
                const expired = new Date(i.expires_at).getTime() < now;
                return (
                  <tr key={i.id} className="border-t align-middle">
                    <td className="py-3 pr-3">{i.full_name ?? "—"}<span className="block text-sm text-soft">{i.email}</span></td>
                    <td className="py-3 pr-3">{expired ? <span className="text-[#9A5B00]">Invite expired</span> : <>Invited<span className="block text-sm text-soft">until {ist(i.expires_at)}</span></>}</td>
                    <td className="py-2 pr-2 capitalize">{i.role}</td>
                    <td className="py-2 pr-2 text-muted-foreground">—</td>
                    <td className="py-3 pr-3 text-right">—</td>
                    <td className="py-3">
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
                    <td className="py-3 pr-3">
                      {p.full_name ?? "—"}
                      {p.id === me.id ? " (you)" : ""}
                      <span className="block text-sm text-soft">{p.email}</span>
                    </td>
                    <td className="py-3 pr-3">{off ? <>Deactivated<span className="block text-xs">{ist(p.deactivated_at)}</span></> : p.is_out_of_office ? "Active · out of office" : "Active"}</td>
                    <td className="py-3 pr-3">
                      {off ? (
                        <span className="capitalize">{p.role}</span>
                      ) : (
                        <RoleSelect id={p.id} role={p.role} label={`Role for ${p.full_name ?? p.email}`} locked={p.role === "admin" && activeAdmins <= 1 ? "The last admin can’t be changed to another role" : undefined} />
                      )}
                    </td>
                    <td className="py-3 pr-3">{ist(lastSignIns.get(p.id))}</td>
                    <td className="py-3 pr-3 text-right tabular-nums">{cases.filter((c) => c.assignedTo === p.id).length}</td>
                    <td className="py-3">
                      {off ? (
                        <form action={reactivateStaffAction}><input type="hidden" name="id" value={p.id} /><Button size="sm" variant="outline" type="submit">Reactivate</Button></form>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {(() => {
                            const oooBlocked = p.role === "requester" ? "Requesters don’t review cases" : undefined;
                            const offBlocked = p.id === me.id ? "You can’t deactivate your own account" : p.role === "admin" && activeAdmins <= 1 ? "The last admin can’t be deactivated" : undefined;
                            return (
                              <>
                                <form action={setOutOfOfficeAction}>
                                  <input type="hidden" name="id" value={p.id} />
                                  <input type="hidden" name="out" value={p.is_out_of_office ? "0" : "1"} />
                                  <span title={oooBlocked}>
                                    <Button type="submit" size="sm" variant="outline" disabled={!!oooBlocked}>{p.is_out_of_office ? "Mark available" : "Out of office"}</Button>
                                  </span>
                                </form>
                                <form action={deactivateStaffAction}>
                                  <input type="hidden" name="id" value={p.id} />
                                  <span title={offBlocked}>
                                    <Button type="submit" size="sm" variant="outline" disabled={!!offBlocked} className="text-[#C62828]">Deactivate</Button>
                                  </span>
                                </form>
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Insight className="mt-4">Deactivate ends every session at once, blocks sign-in and moves open cases to the least-loaded reviewer. The person&apos;s history stays in the audit log. The last admin can&apos;t be deactivated or demoted.</Insight>
      </Panel>

      <Panel title="Supplier accounts" count={`${vendors.length} ${vendors.length === 1 ? "account" : "accounts"}`}>
        <p className="mb-3 text-base text-soft">Supplier accounts are created by email sign-in and are always suppliers.</p>
        <ul className="grid gap-2 text-base">
          {vendors.map((v) => (
            <li key={v.id}>{v.full_name ?? "—"} · {v.email}</li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
