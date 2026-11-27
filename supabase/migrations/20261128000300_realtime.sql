-- Happy Vendors · Phase 4 · Realtime for the live run view and dashboards.
--
-- Postgres Changes delivers an INSERT/UPDATE event to a subscriber only if that subscriber can
-- SELECT the row under RLS (evaluated with their JWT). So the existing policies decide who hears
-- what:
--   runs        → owner vendor + staff         (vendor sees their own run status)
--   run_stages  → staff only                   (vendors never receive stage events)
--   findings    → staff only                   (internal fraud reasoning)
--   notifications → recipient (+ admin)
-- DELETE events are not filtered by RLS and carry only the primary key, so the app never
-- relies on them and no table here uses REPLICA IDENTITY FULL (old rows would leak).
--
-- Idempotent: safe to run even though 20261128000200_rls.sql already added some tables.

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['runs', 'run_stages', 'findings', 'notifications'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Every published table must keep RLS on (defence in depth: fail loudly if someone disables it).
do $$
declare
  t text;
begin
  foreach t in array array['runs', 'run_stages', 'findings', 'notifications'] loop
    if not (select relrowsecurity from pg_class where oid = format('public.%I', t)::regclass) then
      raise exception 'RLS must be enabled on public.% before it is published to realtime', t;
    end if;
  end loop;
end $$;
