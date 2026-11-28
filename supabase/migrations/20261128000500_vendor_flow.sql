-- Happy Vendors · Phase 6 · Vendor flow
--
-- 1. documents.ai_reading: the AI reading taken when the vendor uploads a document (smart upload /
--    pre-fill). Stored with the file's sha256, so the pipeline can reuse it for the SAME bytes instead
--    of reading the document a second time (one AI call per document stays true, Assumption 15).
--    Pipeline-owned: vendors can never write it (guard trigger below).
-- 2. messages joins the Realtime publication, so the vendor's status page updates when a reviewer
--    decides (that writes vendors + messages, not runs). RLS still applies: a vendor hears only
--    their own messages.

alter table public.documents add column if not exists ai_reading jsonb;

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
  new.ai_reading            := null;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    if not (select relrowsecurity from pg_class where oid = 'public.messages'::regclass) then
      raise exception 'Refusing to publish public.messages without RLS';
    end if;
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
