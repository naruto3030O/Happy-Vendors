-- Happy Vendors · Phase 7.5 · Requesters, staff onboarding, vendor invites, MSME
--
-- 1. Fourth role "requester" (an employee who needs a vendor). Requesters are NOT staff: they can't
--    read vendors, findings, bank data, rules or settings — only their own invites (view below).
-- 2. Staff accounts have a status: active | deactivated. Every role helper requires "active", so a
--    deactivated account loses all data access at once, even with a still-valid JWT.
-- 3. auth_tokens: one-time staff-invite (48 h) and password-reset (1 h) links, stored as SHA-256
--    hashes. Service role only (RLS on, no policies).
-- 4. vendor_invites: the business need behind an application (who asked, by when, why, spend).
-- 5. MSME (Udyam) columns on vendors; system-managed ones are guarded against vendor writes.

-- ─────────────────────────────────────────────── roles + status
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('vendor', 'requester', 'reviewer', 'admin'));
alter table public.profiles
  add column if not exists status         text not null default 'active',
  add column if not exists deactivated_at timestamptz,
  add column if not exists welcomed_at    timestamptz;
alter table public.profiles drop constraint if exists profiles_status_check;
alter table public.profiles add constraint profiles_status_check check (status in ('active', 'deactivated'));

create or replace function public.app_role()
returns text language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and status = 'active'
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('reviewer', 'admin') from public.profiles where id = auth.uid() and status = 'active'), false)
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid() and status = 'active'), false)
$$;

create or replace function public.is_requester()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'requester' from public.profiles where id = auth.uid() and status = 'active'), false)
$$;
revoke all on function public.is_requester() from public, anon;
grant execute on function public.is_requester() to authenticated, service_role;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role text := coalesce(new.raw_app_meta_data ->> 'role', 'vendor');
begin
  if v_role not in ('vendor', 'requester', 'reviewer', 'admin') then
    v_role := 'vendor';
  end if;
  insert into public.profiles (id, role, full_name, email)
  values (new.id, v_role, new.raw_user_meta_data ->> 'full_name', new.email);
  return new;
end;
$$;

-- Deactivation: end every session of a user now (refresh tokens go with their sessions).
create or replace function public.revoke_user_sessions(p_user_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_user_sessions(uuid) to service_role;

-- ─────────────────────────────────────────────── one-time links
create table if not exists public.auth_tokens (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('staff_invite', 'password_reset')),
  email       text not null,
  role        text check (role in ('requester', 'reviewer', 'admin')),
  full_name   text,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  created_by  uuid references public.profiles (id) on delete set null,
  used_at     timestamptz,
  cancelled_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists auth_tokens_email_idx on public.auth_tokens (email, kind);
alter table public.auth_tokens enable row level security; -- no policies: service role only

-- ─────────────────────────────────────────────── vendor invites
create table if not exists public.vendor_invites (
  id                        uuid primary key default gen_random_uuid(),
  token_hash                text not null unique,
  company_name              text not null,
  contact_email             text not null,
  needed_by                 date not null,
  category                  text not null,
  expected_annual_spend_inr numeric not null default 0,
  reason                    text not null,
  urgent_justification      text,
  spend_status              text not null default 'not_required'
                            check (spend_status in ('not_required', 'unverified', 'confirmed', 'rejected')),
  spend_reviewed_by         uuid references public.profiles (id),
  spend_reviewed_at         timestamptz,
  status                    text not null default 'sent' check (status in ('sent', 'accepted', 'cancelled')),
  requested_by              uuid not null references public.profiles (id),
  vendor_id                 uuid,
  accepted_at               timestamptz,
  expires_at                timestamptz not null,
  created_at                timestamptz not null default now()
);
create index if not exists vendor_invites_requested_by_idx on public.vendor_invites (requested_by);
alter table public.vendor_invites enable row level security;
drop policy if exists vendor_invites_select on public.vendor_invites;
create policy vendor_invites_select on public.vendor_invites for select to authenticated
  using (requested_by = (select auth.uid()) and public.is_requester() or public.is_staff());
drop policy if exists vendor_invites_admin_all on public.vendor_invites;
create policy vendor_invites_admin_all on public.vendor_invites for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

alter table public.vendors
  add column if not exists invite_id          uuid references public.vendor_invites (id) on delete set null,
  add column if not exists udyam_number       text,
  add column if not exists msme_class_claimed text check (msme_class_claimed in ('micro', 'small', 'medium')),
  add column if not exists msme_class         text check (msme_class in ('micro', 'small', 'medium')),
  add column if not exists msme_activity      text,
  add column if not exists msme_verified      boolean not null default false,
  add column if not exists payment_terms_days integer;
alter table public.vendor_invites drop constraint if exists vendor_invites_vendor_fk;
alter table public.vendor_invites add constraint vendor_invites_vendor_fk foreign key (vendor_id) references public.vendors (id) on delete set null;

-- A requester sees the progress of their own invites only: invite fields + the vendor's status,
-- never findings, documents or bank data. (Runs as the view owner; filtered to the caller.)
create or replace view public.my_vendor_invites with (security_invoker = false) as
  select i.id, i.company_name, i.contact_email, i.needed_by, i.category, i.expected_annual_spend_inr,
         i.reason, i.urgent_justification, i.spend_status, i.status, i.created_at, i.expires_at, i.accepted_at,
         v.status as vendor_status, v.legal_name as vendor_legal_name
    from public.vendor_invites i
    left join public.vendors v on v.id = i.vendor_id
   where i.requested_by = auth.uid() and public.is_requester();
revoke all on public.my_vendor_invites from public, anon;
grant select on public.my_vendor_invites to authenticated;

-- Vendors can't set system-managed columns (no self-approval, no self-verified MSME, no invite swap).
create or replace function public.guard_vendor_system_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status             := 'draft';
    new.priority_score     := 0;
    new.priority_reasons   := '[]'::jsonb;
    new.is_strategic       := false;
    new.invite_id          := null;
    new.msme_class         := null;
    new.msme_activity      := null;
    new.msme_verified      := false;
    new.payment_terms_days := null;
    return new;
  end if;

  if new.status              is distinct from old.status
     or new.priority_score     is distinct from old.priority_score
     or new.priority_reasons   is distinct from old.priority_reasons
     or new.is_strategic       is distinct from old.is_strategic
     or new.owner_profile_id   is distinct from old.owner_profile_id
     or new.invite_id          is distinct from old.invite_id
     or new.msme_class         is distinct from old.msme_class
     or new.msme_activity      is distinct from old.msme_activity
     or new.msme_verified      is distinct from old.msme_verified
     or new.payment_terms_days is distinct from old.payment_terms_days then
    raise exception 'Vendors cannot change system-managed fields' using errcode = '42501';
  end if;
  return new;
end;
$$;
