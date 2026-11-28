// RLS regression test: applies supabase/migrations to an in-memory Postgres (PGlite)
// with minimal stubs for Supabase auth/storage, then checks who can see/do what.
// Run: npm run test:rls
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const migDir = process.argv[2] ?? fileURLToPath(new URL("../migrations", import.meta.url));
const db = new PGlite();

// Minimal stand-ins for what Supabase provides.
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}');
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
  create publication supabase_realtime;
  grant usage on schema public, auth, storage to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`);

for (const f of fs.readdirSync(migDir).sort()) {
  try { await db.exec(fs.readFileSync(path.join(migDir, f), "utf8")); }
  catch (e) { console.log("MIGRATION ERROR in", f, ":", e.message); process.exit(2); }
  console.log("applied", f);
}
await db.exec(`grant execute on all functions in schema auth to authenticated; grant select, insert, delete on storage.objects to authenticated;`);

const ids = { vendor: "11111111-1111-1111-1111-111111111111", vendor2: "22222222-2222-2222-2222-222222222222",
  reviewer: "33333333-3333-3333-3333-333333333333", admin: "44444444-4444-4444-4444-444444444444",
  requester: "55555555-5555-5555-5555-555555555555", requester2: "66666666-6666-6666-6666-666666666666" };
for (const [k, id] of Object.entries(ids)) {
  const role = k.startsWith("vendor") ? "vendor" : k.startsWith("requester") ? "requester" : k;
  await db.query(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, $3, $4)`,
    [id, `${k}@x.test`, { role }, { full_name: k, role: "admin" /* user-controlled: must be ignored */ }]);
}

async function as(who, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${ids[who]}', false); set role authenticated;`);
  try { return await db.query(sql, params); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
let pass = 0, fail = 0;
async function expect(name, fn, shouldSucceed, check) {
  let ok, detail;
  try { const r = await fn(); ok = check ? check(r) : true; detail = JSON.stringify(r.rows ?? r).slice(0, 120); }
  catch (e) { ok = false; detail = e.message; }
  const good = ok === shouldSucceed;
  if (good) pass++; else fail++;
  console.log(`${good ? "PASS" : "FAIL"}  ${name}  -> ${detail}`);
}

console.log((await db.query(`select email, role from public.profiles order by email`)).rows);

await expect("vendor creates own draft vendor (status forced to draft)", () =>
  as("vendor", `insert into vendors (owner_profile_id, legal_name, status, priority_score) values ($1, 'Sharma Traders', 'approved', 99) returning status, priority_score`, [ids.vendor]),
  true, r => r.rows[0].status === "draft" && r.rows[0].priority_score === 0);
await expect("vendor cannot create vendor owned by someone else", () =>
  as("vendor", `insert into vendors (owner_profile_id, legal_name) values ($1, 'Evil')`, [ids.vendor2]), false);
await expect("vendor cannot self-approve", () =>
  as("vendor", `update vendors set status = 'approved' returning id`), false);
await expect("vendor can edit own draft fields", () =>
  as("vendor", `update vendors set city = 'New Delhi' returning city`), true, r => r.rows.length === 1);
await expect("vendor2 cannot see vendor1's application", () =>
  as("vendor2", `select * from vendors`), true, r => r.rows.length === 0);
await expect("vendor cannot change own role", () =>
  as("vendor", `update profiles set role = 'admin' where id = $1`, [ids.vendor]), false);
await expect("reviewer sees all vendors", () =>
  as("reviewer", `select * from vendors`), true, r => r.rows.length === 1);
await expect("reviewer cannot write rules_config", () =>
  as("reviewer", `insert into rules_config (version, data, is_active) values (1, '{}', true)`), false);
await expect("admin can write rules_config", () =>
  as("admin", `insert into rules_config (version, data, is_active) values (1, '{}', true) returning version`), true);
await expect("vendor cannot read rules_config", () =>
  as("vendor", `select * from rules_config`), true, r => r.rows.length === 0);
await expect("vendor cannot read findings (internal fraud reasoning)", async () => {
  const v = (await db.query(`select id from vendors limit 1`)).rows[0].id;
  const s = (await db.query(`insert into submissions (vendor_id, submitted_at) values ($1, now()) returning id`, [v])).rows[0].id;
  const r = (await db.query(`insert into runs (submission_id) values ($1) returning id`, [s])).rows[0].id;
  await db.query(`insert into findings (run_id, stage_key, check_code, severity, internal_message) values ($1, 'risk', 'DUP_BANK', 'blocker', 'secret')`, [r]);
  return as("vendor", `select * from findings`);
}, true, r => r.rows.length === 0);
await expect("vendor cannot see risk flags on their own vendor (E3 fraud flag)", async () => {
  const v = (await db.query(`select id from vendors where owner_profile_id = $1 limit 1`, [ids.vendor])).rows[0].id;
  await db.query(`insert into risk_flags (vendor_id, code, note) values ($1, 'DUPLICATE_BANK_ACCOUNT', 'secret')`, [v]);
  return as("vendor", `select * from risk_flags`);
}, true, r => r.rows.length === 0);
await expect("reviewer can see risk flags", () => as("reviewer", `select * from risk_flags`), true, r => r.rows.length === 1);
await expect("vendor cannot insert a risk flag", async () => {
  const v = (await db.query(`select id from vendors limit 1`)).rows[0].id;
  return as("vendor", `insert into risk_flags (vendor_id, code, note) values ('${v}', 'X', 'y')`);
}, false);
await expect("vendor CAN read own run status", () => as("vendor", `select status from runs`), true, r => r.rows.length === 1);
await expect("vendor cannot edit a submitted submission", () =>
  as("vendor", `update submissions set form_data = '{"x":1}' returning id`), true, r => r.rows.length === 0);
await expect("audit_log: vendor insert stamps real actor", () =>
  as("vendor", `insert into audit_log (actor_role, action, entity) values ('admin', 'test', 'x')`), true);
await expect("audit_log: stamped role is vendor, not forged admin", () =>
  db.query(`select actor_role from audit_log`), true, r => r.rows[0].actor_role === "vendor");
await expect("audit_log: vendor cannot read", () => as("vendor", `select * from audit_log`), true, r => r.rows.length === 0);
await expect("audit_log: admin can read", () => as("admin", `select * from audit_log`), true, r => r.rows.length === 1);
await expect("audit_log: even superuser cannot update", () => db.query(`update audit_log set action = 'x'`), false);
await expect("audit_log: even superuser cannot delete", () => db.query(`delete from audit_log`), false);
await expect("storage: vendor uploads into own folder", () =>
  as("vendor", `insert into storage.objects (bucket_id, name) values ('vendor-documents', $1)`, [`${ids.vendor}/sub/gst.pdf`]), true);
await expect("storage: vendor cannot upload into another folder", () =>
  as("vendor", `insert into storage.objects (bucket_id, name) values ('vendor-documents', $1)`, [`${ids.vendor2}/sub/gst.pdf`]), false);
await expect("storage: vendor2 cannot see vendor1 files", () => as("vendor2", `select * from storage.objects`), true, r => r.rows.length === 0);
await expect("storage: reviewer sees files", () => as("reviewer", `select * from storage.objects`), true, r => r.rows.length === 1);
await expect("notifications unique (run, recipient, type)", async () => {
  const r = (await db.query(`select id from runs limit 1`)).rows[0].id;
  await db.query(`insert into notifications (recipient_id, run_id, type, channel) values ($1, $2, 'reminder_50', 'email')`, [ids.reviewer, r]);
  return db.query(`insert into notifications (recipient_id, run_id, type, channel) values ($1, $2, 'reminder_50', 'email')`, [ids.reviewer, r]);
}, false);

await expect("realtime publishes exactly runs, run_stages, findings, notifications, messages", () =>
  db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by tablename`),
  true, r => JSON.stringify(r.rows.map(x => x.tablename)) === JSON.stringify(["findings", "messages", "notifications", "run_stages", "runs"]));
await expect("vendor cannot write the stored AI reading of their own document", async () => {
  const s = (await db.query(`select s.id from submissions s join vendors v on v.id = s.vendor_id where v.owner_profile_id = $1 limit 1`, [ids.vendor])).rows[0].id;
  await db.query(`update submissions set submitted_at = null where id = $1`, [s]);
  await db.query(`update vendors set status = 'draft' where owner_profile_id = $1`, [ids.vendor]);
  return as("vendor", `insert into documents (submission_id, slot, storage_path, ai_reading) values ($1, 'gst_certificate', 'x', '{"forged":true}') returning ai_reading`, [s]);
}, true, r => r.rows.length === 1 && r.rows[0].ai_reading === null);
await expect("vendor cannot see review progress (checklist ticks)", async () => {
  const r = (await db.query(`select id from runs limit 1`)).rows[0].id;
  await db.query(`insert into review_progress (run_id, checklist) values ($1, '{"x":{"checked":true}}')`, [r]);
  return as("vendor", `select * from review_progress`);
}, true, r => r.rows.length === 0);
await expect("reviewer can tick the checklist", () => as("reviewer", `update review_progress set checklist = '{}' returning run_id`), true, r => r.rows.length === 1);
await expect("reviewer cannot write settings history", () =>
  as("reviewer", `insert into config_versions (kind, version, data) values ('settings', 1, '{}')`), false);
await expect("admin can write settings history", () =>
  as("admin", `insert into config_versions (kind, version, data) values ('settings', 1, '{}') returning version`), true);
await expect("daily digest at most once per reviewer per day", async () => {
  await db.query(`insert into notifications (recipient_id, type, channel, digest_date) values ($1, 'daily_digest', 'email', '2026-11-29')`, [ids.reviewer]);
  return db.query(`insert into notifications (recipient_id, type, channel, digest_date) values ($1, 'daily_digest', 'email', '2026-11-29')`, [ids.reviewer]);
}, false);
// ── Phase 7.5: requesters, invites, deactivation
await expect("requester role is copied from app_metadata", () => db.query(`select role from profiles where id = $1`, [ids.requester]), true, r => r.rows[0].role === "requester");
for (const t of ["vendors", "findings", "bank_accounts", "documents", "runs", "rules_config", "settings", "audit_log", "risk_flags", "review_progress", "messages"]) {
  await expect(`requester reads nothing from ${t}`, () => as("requester", `select * from ${t}`), true, r => r.rows.length === 0);
}
await expect("requester cannot read the stored files", () => as("requester", `select * from storage.objects`), true, r => r.rows.length === 0);
await expect("requester sees own invites; staff see all", async () => {
  await db.query(`insert into vendor_invites (token_hash, company_name, contact_email, needed_by, category, reason, requested_by, expires_at) values ('h1', 'Kaveri', 'k@x.test', current_date + 2, 'Raw materials', 'need spices', $1, now() + interval '14 days')`, [ids.requester]);
  await db.query(`insert into vendor_invites (token_hash, company_name, contact_email, needed_by, category, reason, requested_by, expires_at) values ('h2', 'Other', 'o@x.test', current_date + 9, 'Logistics', 'need trucks', $1, now() + interval '14 days')`, [ids.requester2]);
  return as("requester", `select company_name from vendor_invites`);
}, true, r => r.rows.length === 1 && r.rows[0].company_name === "Kaveri");
await expect("requester's status view shows only their own invites", () => as("requester", `select company_name, vendor_status from my_vendor_invites`), true, r => r.rows.length === 1);
await expect("reviewer sees every invite", () => as("reviewer", `select * from vendor_invites`), true, r => r.rows.length === 2);
await expect("requester cannot change an invite (e.g. confirm their own spend)", () => as("requester", `update vendor_invites set spend_status = 'confirmed' returning id`), true, r => r.rows.length === 0);
await expect("vendor cannot see invites", () => as("vendor", `select * from vendor_invites`), true, r => r.rows.length === 0);
await expect("vendor cannot mark themselves MSME-verified", () => as("vendor", `update vendors set msme_verified = true returning id`), false);
await expect("one-time links are invisible to every signed-in role", () => as("admin", `select * from auth_tokens`), true, r => r.rows.length === 0);
await expect("only the service role can revoke sessions", () => as("admin", `select revoke_user_sessions('${ids.reviewer}')`), false);
await expect("a deactivated reviewer loses all staff access at once", async () => {
  await db.query(`update profiles set status = 'deactivated' where id = $1`, [ids.reviewer]);
  return as("reviewer", `select * from vendors`);
}, true, r => r.rows.length === 0);
await db.query(`update profiles set status = 'active' where id = $1`, [ids.reviewer]);
await expect("every published table has RLS enabled", () =>
  db.query(`select c.relname from pg_publication_tables p join pg_class c on c.relname = p.tablename and c.relnamespace = 'public'::regnamespace
            where p.pubname = 'supabase_realtime' and not c.relrowsecurity`),
  true, r => r.rows.length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
