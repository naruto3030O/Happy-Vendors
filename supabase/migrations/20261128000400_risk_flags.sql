-- Phase 5 (E3): fraud / risk flags on vendors, visible to staff only.
--
-- When a new application uses a bank account that already belongs to another vendor, BOTH vendors
-- are flagged for review. The flag cannot live on `vendors` itself: vendors can read their own
-- row, and a vendor must never learn that they were flagged or why (CLAUDE.md Section 10).

create table if not exists public.risk_flags (
  id                uuid primary key default gen_random_uuid(),
  vendor_id         uuid not null references public.vendors (id) on delete cascade,
  related_vendor_id uuid references public.vendors (id) on delete set null,
  run_id            uuid references public.runs (id) on delete set null,
  code              text not null,                 -- e.g. DUPLICATE_BANK_ACCOUNT
  note              text not null,                 -- internal wording, staff only
  resolved          boolean not null default false,
  resolved_by       uuid references public.profiles (id) on delete set null,
  resolved_at       timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists risk_flags_vendor_idx on public.risk_flags (vendor_id) where not resolved;

alter table public.risk_flags enable row level security;

-- Staff read and resolve; admins everything; vendors nothing. The pipeline writes with the service role.
drop policy if exists risk_flags_select_staff on public.risk_flags;
create policy risk_flags_select_staff on public.risk_flags for select to authenticated
  using (public.is_staff());
drop policy if exists risk_flags_update_staff on public.risk_flags;
create policy risk_flags_update_staff on public.risk_flags for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
drop policy if exists risk_flags_admin_all on public.risk_flags;
create policy risk_flags_admin_all on public.risk_flags for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
