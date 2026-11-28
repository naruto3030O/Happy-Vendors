-- Happy Vendors · Phase 7 · Reviewer workspace + admin console
--
-- 1. notifications carry their own text (in-app inbox) and email outcome; a new 'reassigned' type;
--    the daily digest is sent at most once per reviewer per IST day.
-- 2. review_progress: checklist ticks saved on every tick, per case (Section 7.1: "work is never
--    lost on logout"). The final decision still goes to `reviews`.
-- 3. config_versions: version history for settings (security, autonomy, SLA, demo mode) and the
--    strategic-partner list. rules_config / checklist_config already keep their own versions.

alter table public.notifications
  add column if not exists title        text,
  add column if not exists body         text,
  add column if not exists link         text,
  add column if not exists email_status text,
  add column if not exists digest_date  date;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('assigned', 'reassigned', 'reminder_50', 'urgent_80', 'breach_escalation', 'daily_digest'));

create unique index if not exists notifications_digest_once
  on public.notifications (recipient_id, digest_date) where type = 'daily_digest';

create table if not exists public.review_progress (
  run_id     uuid primary key references public.runs (id) on delete cascade,
  checklist  jsonb not null default '{}'::jsonb,   -- {item_key: {checked, by, at}}
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.review_progress enable row level security;
drop policy if exists review_progress_staff on public.review_progress;
create policy review_progress_staff on public.review_progress for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

create table if not exists public.config_versions (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('settings', 'strategic_partners')),
  version    integer not null,
  data       jsonb not null,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (kind, version)
);
alter table public.config_versions enable row level security;
drop policy if exists config_versions_select_staff on public.config_versions;
create policy config_versions_select_staff on public.config_versions for select to authenticated
  using (public.is_staff());
drop policy if exists config_versions_admin_all on public.config_versions;
create policy config_versions_admin_all on public.config_versions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
