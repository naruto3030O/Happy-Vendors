import Link from "next/link";
import { DevOnly } from "@/components/hv/dev-mode";
import { auditLabel } from "@/lib/labels";

const ROLE_WORD: Record<string, string> = { admin: "Admin", reviewer: "Reviewer", requester: "Requester", vendor: "Supplier", staff: "Staff", system: "Automatic" };
const ENTITY_WORD: Record<string, string> = { auth: "Sign-in", run: "Case", vendor: "Vendor", profile: "User", rules_config: "Rules", checklist_config: "Checklist", settings: "Settings", database: "Demo data", vendor_invite: "Vendor invite", audit_log: "Audit log", system: "System", config: "Configuration", strategic_partners: "Strategic partners", risk_flag: "Risk flag" };
/** Never a raw key on screen (A2): unknown entities read as words. */
const entityWord = (e: string) => ENTITY_WORD[e] ?? (e.charAt(0).toUpperCase() + e.slice(1)).replace(/_/g, " ");
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { queryAudit } from "@/lib/audit/query";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/dashboard/widgets";
import { PageTitle } from "@/components/hv/ui";

const ist = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
const ENTITIES = ["run", "vendor", "config", "auth", "profile", "database", "audit_log", "system"];

/** Audit log viewer (Section 14): append-only, filterable, CSV export. */
export default async function AuditPage({ searchParams }: PageProps<"/admin/audit">) {
  await requireRole(["admin"], "/admin/audit");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const f = { action: str("action"), entity: str("entity"), actor: str("actor"), from: str("from"), to: str("to") };
  const supabase = await createClient();
  const [rows, { data: people }] = await Promise.all([queryAudit(supabase, f, 300), supabase.from("profiles").select("id, full_name, email")]);
  const who = (id: string | null) => {
    if (!id) return "system";
    const p = (people ?? []).find((x) => x.id === id);
    return p?.full_name ?? p?.email ?? id.slice(0, 8);
  };
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      <PageTitle green="log" sub="Every action in the system, newest first. Nobody — admins included — can edit or delete an entry. Times in IST.">
        Audit
      </PageTitle>
      {/* Filters wrap and shrink to the screen on phones; only the table scrolls sideways (in its own box). */}
      <form className="flex min-w-0 flex-wrap items-end gap-3 border-b border-dotted border-[#9A9A9A] pb-6" method="get">
        <label className="grid w-full min-w-0 gap-1.5 sm:w-auto">
          <span className="text-sm text-soft">Action</span>
          <select name="action" defaultValue={f.action ?? ""} className="w-full sm:w-auto sm:max-w-64">
            <option value="">Any action</option>
            <option value="auth.">Sign-ins</option>
            <option value="review.">Decisions</option>
            <option value="case.">Assignments</option>
            <option value="run.">Checks</option>
            <option value="rules.">Rule changes</option>
            <option value="settings.">Settings changes</option>
            <option value="user.">User changes</option>
            <option value="sla.">Deadlines</option>
            <option value="bank.">Bank details viewed</option>
            {f.action && !["auth.", "review.", "case.", "run.", "rules.", "settings.", "user.", "sla.", "bank."].includes(f.action) && <option value={f.action}>{f.action}</option>}
          </select>
        </label>
        <label className="grid w-full min-w-0 gap-1.5 sm:w-auto">
          <span className="text-sm text-soft">About</span>
        <select name="entity" defaultValue={f.entity ?? ""} className="w-full sm:w-auto sm:max-w-64">
          <option value="">Anything</option>
          {ENTITIES.map((e) => (
            <option key={e} value={e}>{entityWord(e)}</option>
          ))}
        </select>
        </label>
        <label className="grid w-full min-w-0 gap-1.5 sm:w-auto">
          <span className="text-sm text-soft">Who</span>
        <select name="actor" defaultValue={f.actor ?? ""} className="w-full sm:w-auto sm:max-w-64">
          <option value="">Anyone</option>
          {(people ?? []).map((p) => (
            <option key={p.id} value={p.id}>{p.full_name ?? p.email}</option>
          ))}
        </select>
        </label>
        <label className="grid w-full min-w-0 gap-1.5 sm:w-auto">
          <span className="text-sm text-soft">From</span>
          <input name="from" type="date" defaultValue={f.from} className="w-full sm:w-auto" />
        </label>
        <label className="grid w-full min-w-0 gap-1.5 sm:w-auto">
          <span className="text-sm text-soft">To</span>
          <input name="to" type="date" defaultValue={f.to} className="w-full sm:w-auto" />
        </label>
        <Button type="submit" className="h-11">Filter</Button>
        <Link href="/admin/audit" className="pb-2.5 text-base font-medium text-link underline underline-offset-4">Clear</Link>
        {/* The result count and the export sit with the filters they apply to. */}
        <span className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-1 pb-2.5 text-base">
          <span className="text-soft">{rows.length === 300 ? "300+ entries" : `${rows.length} ${rows.length === 1 ? "entry" : "entries"}`}</span>
          <a href={`/admin/audit/export${qs ? `?${qs}` : ""}`} className="font-medium text-link underline underline-offset-4">Export CSV (these filters)</a>
        </span>
      </form>
      <Panel title="Entries" count={rows.length === 300 ? "latest 300, newest first" : "newest first"}>
        <div className="max-w-full overflow-x-auto overscroll-x-contain">
          <table className="w-full min-w-[51.25rem] text-base">
            <thead className="text-left text-sm font-medium text-soft">
              <tr>
                <th className="py-1 pr-2 font-medium">When (IST)</th>
                <th className="py-1 pr-2 font-medium">Who</th>
                <th className="py-1 pr-2 font-medium">Action</th>
                <th className="py-1 pr-2 font-medium">Entity</th>
                <th className="py-1 font-medium"><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-[#E6E6E6] align-top">
                  <td className="py-3 pr-3 whitespace-nowrap">{ist(r.at)}</td>
                  <td className="py-3 pr-3">
                    {r.actor_id ? who(r.actor_id) : "System"}
                    <span className="block text-sm text-soft">{ROLE_WORD[r.actor_role] ?? r.actor_role}{r.action === "auth.demo_sign_in" ? " · demo sign-in" : ""}</span>
                  </td>
                  <td className="py-3 pr-3" title={r.action}>
                    {auditLabel(r.action)}
                    <DevOnly><span className="block text-sm text-soft">{r.action}</span></DevOnly>
                  </td>
                  <td className="py-3 pr-3 text-sm">
                    {entityWord(r.entity)}
                    {r.entity_id && r.entity === "run" ? (
                      <>
                        {" · "}
                        <Link className="font-medium text-link underline underline-offset-4" href={`/reviewer/cases/${r.entity_id}`}>Open case</Link>
                      </>
                    ) : null}
                    {r.entity_id ? <DevOnly> · {String(r.entity_id).slice(0, 8)}</DevOnly> : null}
                  </td>
                  <td className="py-3 text-sm">
                    <DevOnly>
                    <details>
                      <summary className="cursor-pointer font-medium text-link underline underline-offset-4">Dev · raw before / after</summary>
                      <pre className="mt-2 max-w-xl overflow-auto rounded-2xl bg-lilac p-3 whitespace-pre-wrap">{JSON.stringify({ before: r.before, after: r.after }, null, 1)}</pre>
                    </details>
                    </DevOnly>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
