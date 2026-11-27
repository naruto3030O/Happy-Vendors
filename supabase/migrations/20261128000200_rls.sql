-- VendorGate · Phase 1 · Row-level security, guard triggers, storage, realtime
-- Section 6 RLS: vendors read/write only rows they own; reviewers read all vendor
-- data but cannot write config; admins full access; audit_log insert-only for
-- everyone, select for admin.
--
-- Trust model:
--   * auth.uid() IS NULL  → service role (pipeline / seed) or SQL editor. RLS is
--     bypassed by service role anyway; guard triggers also let it through.
--   * Role comes ONLY from profiles.role, which is set from app_metadata (not
--     user-editable) and can only be changed by an admin.

-- ═════════════════════════════════════════════════════════════ helper functions
-- SECURITY DEFINER so policies can read profiles/vendors without recursing into RLS.

create or replace function public.app_role()
returns text language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('reviewer', 'admin') from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.owns_vendor(p_vendor_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.vendors v
                 where v.id = p_vendor_id and v.owner_profile_id = auth.uid())
$$;

-- Vendor may edit only while the application is a draft or waiting on them (pending).
create or replace function public.vendor_editable(p_vendor_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.vendors v
                 where v.id = p_vendor_id and v.owner_profile_id = auth.uid()
                   and v.status in ('draft', 'pending'))
$$;

create or replace function public.owns_submission(p_submission_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.submissions s
                 join public.vendors v on v.id = s.vendor_id
                 where s.id = p_submission_id and v.owner_profile_id = auth.uid())
$$;

-- A submission is editable by its vendor only until it is submitted.
create or replace function public.submission_editable(p_submission_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.submissions s
                 join public.vendors v on v.id = s.vendor_id
                 where s.id = p_submission_id and v.owner_profile_id = auth.uid()
                   and s.submitted_at is null)
$$;

create or replace function public.owns_run(p_run_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.runs r
                 join public.submissions s on s.id = r.submission_id
                 join public.vendors v on v.id = s.vendor_id
                 where r.id = p_run_id and v.owner_profile_id = auth.uid())
$$;

revoke all on function public.app_role(), public.is_staff(), public.is_admin(),
  public.owns_vendor(uuid), public.vendor_editable(uuid), public.owns_submission(uuid),
  public.submission_editable(uuid), public.owns_run(uuid) from public, anon;
grant execute on function public.app_role(), public.is_staff(), public.is_admin(),
  public.owns_vendor(uuid), public.vendor_editable(uuid), public.owns_submission(uuid),
  public.submission_editable(uuid), public.owns_run(uuid) to authenticated, service_role;

-- ═════════════════════════════════════════════════════════════ triggers

-- New auth user → profile. Role is read from app_metadata (only settable with the
-- service role key), never from user_metadata (which the user controls).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role text := coalesce(new.raw_app_meta_data ->> 'role', 'vendor');
begin
  if v_role not in ('vendor', 'reviewer', 'admin') then
    v_role := 'vendor';
  end if;
  insert into public.profiles (id, role, full_name, email)
  values (new.id, v_role, new.raw_user_meta_data ->> 'full_name', new.email);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only an admin (or the service role) may change someone's role.
create or replace function public.guard_profile_role()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null and not public.is_admin() then
    raise exception 'Only an admin can change roles' using errcode = '42501';
  end if;
  if new.id is distinct from old.id then
    raise exception 'Profile id is immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_profile_role
  before update on public.profiles
  for each row execute function public.guard_profile_role();

-- Vendors cannot set their own status, priority or strategic flag (no self-approval).
create or replace function public.guard_vendor_system_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status           := 'draft';
    new.priority_score   := 0;
    new.priority_reasons := '[]'::jsonb;
    new.is_strategic     := false;
    return new;
  end if;

  if new.status           is distinct from old.status
     or new.priority_score   is distinct from old.priority_score
     or new.priority_reasons is distinct from old.priority_reasons
     or new.is_strategic     is distinct from old.is_strategic
     or new.owner_profile_id is distinct from old.owner_profile_id then
    raise exception 'Vendors cannot change system-managed fields' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_vendor_system_columns
  before insert or update on public.vendors
  for each row execute function public.guard_vendor_system_columns();

-- Vendors cannot alter pipeline-owned document columns (AI output, quality scores).
create or replace function public.guard_document_system_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;
  new.detected_type         := null;
  new.extracted             := null;
  new.extraction_confidence := null;
  new.legible               := null;
  new.blur_score            := null;
  return new;
end;
$$;

create trigger guard_document_system_columns
  before insert or update on public.documents
  for each row execute function public.guard_document_system_columns();

-- audit_log is append-only, for every role including the service role.
-- (TRUNCATE in the demo-reset script does not fire row triggers.)
create or replace function public.audit_log_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only' using errcode = '42501';
end;
$$;

create trigger audit_log_no_update
  before update or delete on public.audit_log
  for each row execute function public.audit_log_append_only();

-- Stamp actor_role from the profile so it can't be forged by the client.
create or replace function public.audit_log_stamp_actor()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.actor_id   := auth.uid();
    new.actor_role := public.app_role();
  end if;
  new.at := now();
  return new;
end;
$$;

create trigger audit_log_stamp_actor
  before insert on public.audit_log
  for each row execute function public.audit_log_stamp_actor();

-- ═════════════════════════════════════════════════════════════ enable RLS
alter table public.profiles           enable row level security;
alter table public.vendors            enable row level security;
alter table public.bank_accounts      enable row level security;
alter table public.submissions        enable row level security;
alter table public.documents          enable row level security;
alter table public.runs               enable row level security;
alter table public.notifications      enable row level security;
alter table public.run_stages         enable row level security;
alter table public.findings           enable row level security;
alter table public.reviews            enable row level security;
alter table public.messages           enable row level security;
alter table public.rules_config       enable row level security;
alter table public.checklist_config   enable row level security;
alter table public.settings           enable row level security;
alter table public.strategic_partners enable row level security;
alter table public.gst_registry_mock  enable row level security;
alter table public.audit_log          enable row level security;

-- ═════════════════════════════════════════════════════════════ policies

-- profiles ---------------------------------------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_staff());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy profiles_admin_all on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- vendors ----------------------------------------------------------------
create policy vendors_select on public.vendors for select to authenticated
  using (owner_profile_id = (select auth.uid()) or public.is_staff());
create policy vendors_insert_own on public.vendors for insert to authenticated
  with check (owner_profile_id = (select auth.uid()) and public.app_role() = 'vendor');
create policy vendors_update_own on public.vendors for update to authenticated
  using (owner_profile_id = (select auth.uid()) and status in ('draft', 'pending'))
  with check (owner_profile_id = (select auth.uid()));
create policy vendors_update_staff on public.vendors for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy vendors_admin_delete on public.vendors for delete to authenticated
  using (public.is_admin());

-- bank_accounts ----------------------------------------------------------
create policy bank_select on public.bank_accounts for select to authenticated
  using (public.owns_vendor(vendor_id) or public.is_staff());
create policy bank_vendor_write on public.bank_accounts for all to authenticated
  using (public.vendor_editable(vendor_id)) with check (public.vendor_editable(vendor_id));
create policy bank_admin_all on public.bank_accounts for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- submissions ------------------------------------------------------------
create policy submissions_select on public.submissions for select to authenticated
  using (public.owns_vendor(vendor_id) or public.is_staff());
create policy submissions_insert_own on public.submissions for insert to authenticated
  with check (public.vendor_editable(vendor_id) and submitted_at is null);
create policy submissions_update_draft on public.submissions for update to authenticated
  using (public.owns_vendor(vendor_id) and submitted_at is null)
  with check (public.owns_vendor(vendor_id) and submitted_at is null);
create policy submissions_admin_all on public.submissions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- documents --------------------------------------------------------------
create policy documents_select on public.documents for select to authenticated
  using (public.owns_submission(submission_id) or public.is_staff());
create policy documents_vendor_write on public.documents for all to authenticated
  using (public.submission_editable(submission_id))
  with check (public.submission_editable(submission_id));
create policy documents_admin_all on public.documents for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- runs (written by the pipeline with the service role) ---------------------
create policy runs_select on public.runs for select to authenticated
  using (public.owns_run(id) or public.is_staff());
create policy runs_update_staff on public.runs for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy runs_admin_all on public.runs for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- run_stages / findings: staff only (findings carry internal fraud reasoning) -
create policy run_stages_select_staff on public.run_stages for select to authenticated
  using (public.is_staff());
create policy run_stages_admin_all on public.run_stages for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy findings_select_staff on public.findings for select to authenticated
  using (public.is_staff());
create policy findings_update_staff on public.findings for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy findings_admin_all on public.findings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- reviews ----------------------------------------------------------------
create policy reviews_select_staff on public.reviews for select to authenticated
  using (public.is_staff());
create policy reviews_insert_self on public.reviews for insert to authenticated
  with check (public.is_staff() and reviewer_id = (select auth.uid()));
create policy reviews_update_self on public.reviews for update to authenticated
  using (public.is_staff() and reviewer_id = (select auth.uid()))
  with check (public.is_staff() and reviewer_id = (select auth.uid()));
create policy reviews_admin_all on public.reviews for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- messages ---------------------------------------------------------------
create policy messages_select on public.messages for select to authenticated
  using (public.owns_vendor(vendor_id) or public.is_staff());
create policy messages_insert_staff on public.messages for insert to authenticated
  with check (public.is_staff());
create policy messages_admin_all on public.messages for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- notifications ----------------------------------------------------------
create policy notifications_select_own on public.notifications for select to authenticated
  using (recipient_id = (select auth.uid()) or public.is_admin());
create policy notifications_mark_read on public.notifications for update to authenticated
  using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));
create policy notifications_admin_all on public.notifications for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- config & reference tables: staff read, admin write ----------------------
create policy rules_config_select_staff on public.rules_config for select to authenticated
  using (public.is_staff());
create policy rules_config_admin_all on public.rules_config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy checklist_config_select_staff on public.checklist_config for select to authenticated
  using (public.is_staff());
create policy checklist_config_admin_all on public.checklist_config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy settings_select_staff on public.settings for select to authenticated
  using (public.is_staff());
create policy settings_admin_all on public.settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy strategic_partners_select_staff on public.strategic_partners for select to authenticated
  using (public.is_staff());
create policy strategic_partners_admin_all on public.strategic_partners for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy gst_registry_select_staff on public.gst_registry_mock for select to authenticated
  using (public.is_staff());
create policy gst_registry_admin_all on public.gst_registry_mock for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- audit_log: insert-only for everyone, select for admin --------------------
create policy audit_log_insert on public.audit_log for insert to authenticated
  with check (true);  -- actor_id/actor_role are stamped by trigger, cannot be forged
create policy audit_log_select_admin on public.audit_log for select to authenticated
  using (public.is_admin());
revoke update, delete on public.audit_log from anon, authenticated;

-- ═════════════════════════════════════════════════════════════ storage
-- Private bucket; objects stored under "<owner profile id>/<submission id>/<file>".
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vendor-documents', 'vendor-documents', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/heif'])
on conflict (id) do nothing;

create policy vendor_docs_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'vendor-documents'
              and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy vendor_docs_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'vendor-documents'
         and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_staff()));
create policy vendor_docs_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vendor-documents'
         and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ═════════════════════════════════════════════════════════════ realtime
-- Live run view subscribes to run_stages/runs; in-app notifications to notifications.
-- Realtime respects RLS, so vendors never receive run_stages rows.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.runs, public.run_stages, public.notifications;
  end if;
end $$;
