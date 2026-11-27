-- VendorGate · Phase 1 · Core schema (CLAUDE.md Section 6)
-- Every table: UUID primary key + created_at timestamptz default now().
-- Enumerations are CHECK constraints (easier to evolve than Postgres enums).

-- gen_random_uuid() is built into Postgres 13+; bank numbers use app-level AES-GCM
-- (Section 13), so no pgcrypto dependency is needed here.

-- ─────────────────────────────────────────────────────────────── profiles
create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  role             text not null default 'vendor'
                   check (role in ('vendor', 'reviewer', 'admin')),
  full_name        text,
  email            text,
  last_reauth_at   timestamptz,
  is_out_of_office boolean not null default false,
  mute_non_urgent  boolean not null default false,
  created_at       timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────── vendors
create table public.vendors (
  id                        uuid primary key default gen_random_uuid(),
  owner_profile_id          uuid not null references public.profiles (id) on delete cascade,
  legal_name                text,
  trade_name                text,
  entity_type               text check (entity_type in
                              ('private_limited', 'public_limited', 'llp', 'partnership', 'proprietorship')),
  gstin                     text,
  pan                       text,
  cin_or_llpin              text,
  address_line              text,
  city                      text,
  state                     text,
  pincode                   text,
  contact_name              text,
  contact_email             text,
  contact_phone             text,
  website                   text,
  expected_annual_spend_inr numeric(16, 2),
  category                  text,
  status                    text not null default 'draft'
                            check (status in ('draft', 'processing', 'approved', 'rejected', 'needs_review', 'pending')),
  priority_score            integer not null default 0 check (priority_score between 0 and 100),
  priority_reasons          jsonb not null default '[]'::jsonb,
  is_strategic              boolean not null default false,
  created_at                timestamptz not null default now()
);
create index vendors_owner_idx  on public.vendors (owner_profile_id);
create index vendors_gstin_idx  on public.vendors (gstin);
create index vendors_status_idx on public.vendors (status);

-- ─────────────────────────────────────────────────────────────── bank_accounts
create table public.bank_accounts (
  id                       uuid primary key default gen_random_uuid(),
  vendor_id                uuid not null references public.vendors (id) on delete cascade,
  holder_name              text,
  account_number_hash      text,           -- SHA-256 hex, for duplicate detection (E3)
  account_number_encrypted text,           -- app-level AES-GCM ciphertext; never plaintext
  account_last4            text check (account_last4 ~ '^[0-9]{4}$'),
  ifsc                     text,
  bank_name_from_ifsc      text,
  branch_from_ifsc         text,
  created_at               timestamptz not null default now()
);
create index bank_accounts_vendor_idx on public.bank_accounts (vendor_id);
create index bank_accounts_hash_idx   on public.bank_accounts (account_number_hash);

-- ─────────────────────────────────────────────────────────────── submissions
create table public.submissions (
  id           uuid primary key default gen_random_uuid(),
  vendor_id    uuid not null references public.vendors (id) on delete cascade,
  version      integer not null default 1 check (version >= 1),
  form_data    jsonb not null default '{}'::jsonb,  -- exactly what the vendor typed
  submitted_at timestamptz,                         -- null = still a draft
  source       text check (source in ('form', 'upload', 'mixed')),
  created_at   timestamptz not null default now(),
  unique (vendor_id, version)
);

-- ─────────────────────────────────────────────────────────────── documents
create table public.documents (
  id                    uuid primary key default gen_random_uuid(),
  submission_id         uuid not null references public.submissions (id) on delete cascade,
  slot                  text not null check (slot in
                          ('gst_certificate', 'pan_card', 'cancelled_cheque',
                           'incorporation_certificate', 'msme_certificate', 'other')),
  storage_path          text not null,
  mime_type             text,
  size_bytes            bigint check (size_bytes >= 0),
  sha256                text,
  page_count            integer,
  has_text_layer        boolean,
  blur_score            numeric,
  legible               boolean,
  detected_type         text,
  extracted             jsonb,
  extraction_confidence numeric check (extraction_confidence between 0 and 1),
  created_at            timestamptz not null default now()
);
create index documents_submission_idx on public.documents (submission_id);

-- ─────────────────────────────────────────────────────────────── runs
create table public.runs (
  id                uuid primary key default gen_random_uuid(),
  submission_id     uuid not null references public.submissions (id) on delete cascade,
  status            text not null default 'queued'
                    check (status in ('queued', 'running', 'completed', 'failed')),
  decision          text check (decision in ('approved', 'pending', 'rejected', 'needs_review')),
  config_version    integer,
  started_at        timestamptz,
  finished_at       timestamptz,
  duration_ms       integer,
  trigger           text not null default 'submit'
                    check (trigger in ('submit', 'resubmit', 'manual_rerun')),
  idempotency_key   text unique,           -- Section 17: double-submit returns the same run
  assigned_to       uuid references public.profiles (id) on delete set null,
  entered_review_at timestamptz,
  due_at            timestamptz,
  sla_tier          text,
  created_at        timestamptz not null default now()
);
create index runs_submission_idx on public.runs (submission_id);
create index runs_assigned_idx   on public.runs (assigned_to);
create index runs_status_idx     on public.runs (status, decision);

-- ─────────────────────────────────────────────────────────────── notifications
create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  run_id       uuid references public.runs (id) on delete cascade,
  type         text not null check (type in
                 ('assigned', 'reminder_50', 'urgent_80', 'breach_escalation', 'daily_digest')),
  channel      text not null check (channel in ('email', 'in_app')),
  sent_at      timestamptz,
  read_at      timestamptz,
  created_at   timestamptz not null default now(),
  -- Section 7.1: a reminder is never sent twice
  unique (run_id, recipient_id, type)
);
create index notifications_recipient_idx on public.notifications (recipient_id, read_at);

-- ─────────────────────────────────────────────────────────────── run_stages
create table public.run_stages (
  id          uuid primary key default gen_random_uuid(),
  run_id      uuid not null references public.runs (id) on delete cascade,
  "order"     integer not null,
  key         text not null,
  label       text not null,
  status      text not null default 'waiting'
              check (status in ('waiting', 'running', 'passed', 'warning', 'failed', 'skipped')),
  started_at  timestamptz,
  finished_at timestamptz,
  summary     text,
  output      jsonb,
  created_at  timestamptz not null default now(),
  unique (run_id, key)
);
create index run_stages_run_idx on public.run_stages (run_id, "order");

-- ─────────────────────────────────────────────────────────────── findings
create table public.findings (
  id               uuid primary key default gen_random_uuid(),
  run_id           uuid not null references public.runs (id) on delete cascade,
  stage_key        text not null,
  check_code       text not null,
  severity         text not null check (severity in ('info', 'fixable', 'review', 'blocker')),
  field            text,
  expected         text,
  actual           text,
  evidence         jsonb,          -- {document_id, page, snippet, bbox?}
  internal_message text,           -- staff only (may contain fraud reasoning)
  vendor_message   text,           -- template output; safe to show the vendor
  resolved         boolean not null default false,
  created_at       timestamptz not null default now()
);
create index findings_run_idx  on public.findings (run_id);
create index findings_code_idx on public.findings (check_code);

-- ─────────────────────────────────────────────────────────────── reviews
create table public.reviews (
  id          uuid primary key default gen_random_uuid(),
  run_id      uuid not null references public.runs (id) on delete cascade,
  reviewer_id uuid not null references public.profiles (id),
  checklist   jsonb not null default '{}'::jsonb,   -- {item_key: {checked, by, at}}
  decision    text check (decision in ('approved', 'rejected', 'pending')),
  reason      text,
  overrode_ai boolean not null default false,
  created_at  timestamptz not null default now()
);
create index reviews_run_idx on public.reviews (run_id);

-- ─────────────────────────────────────────────────────────────── messages
create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  vendor_id       uuid not null references public.vendors (id) on delete cascade,
  run_id          uuid references public.runs (id) on delete set null,
  channel         text not null check (channel in ('email', 'portal')),
  subject         text,
  body            text,
  items           jsonb not null default '[]'::jsonb,  -- list of fixes
  sent_at         timestamptz,
  delivery_status text,
  created_at      timestamptz not null default now()
);
create index messages_vendor_idx on public.messages (vendor_id);

-- ─────────────────────────────────────────────────────────────── rules_config
create table public.rules_config (
  id         uuid primary key default gen_random_uuid(),
  version    integer not null unique,
  data       jsonb not null,
  created_by uuid references public.profiles (id),
  is_active  boolean not null default false,
  created_at timestamptz not null default now()
);
-- At most one active version.
create unique index rules_config_one_active on public.rules_config (is_active) where is_active;

-- ─────────────────────────────────────────────────────────────── checklist_config
create table public.checklist_config (
  id         uuid primary key default gen_random_uuid(),
  version    integer not null unique,
  items      jsonb not null,  -- [{key, label, required, applies_when}]
  created_by uuid references public.profiles (id),
  is_active  boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index checklist_config_one_active on public.checklist_config (is_active) where is_active;

-- ─────────────────────────────────────────────────────────────── settings
create table public.settings (
  id         uuid primary key default gen_random_uuid(),
  key        text not null unique,
  value      jsonb not null,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────── strategic_partners
create table public.strategic_partners (
  id              uuid primary key default gen_random_uuid(),
  legal_name      text not null,
  gstin           text not null unique,
  verified_domain text not null,
  tier            text not null default 'tier1',
  added_by        uuid references public.profiles (id),
  created_at      timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────── gst_registry_mock
-- SIMULATED government GST registry (Assumption 3). Same interface as a real GSP adapter.
create table public.gst_registry_mock (
  id                uuid primary key default gen_random_uuid(),
  gstin             text not null unique,
  legal_name        text not null,
  trade_name        text,
  status            text not null check (status in ('Active', 'Cancelled', 'Suspended')),
  state_code        text not null,
  registration_date date,
  created_at        timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────── audit_log
create table public.audit_log (
  id         uuid primary key default gen_random_uuid(),
  actor_id   uuid references public.profiles (id) on delete set null,
  actor_role text,
  action     text not null,
  entity     text not null,
  entity_id  text,
  before     jsonb,
  after      jsonb,
  at         timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index audit_log_at_idx     on public.audit_log (at desc);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
