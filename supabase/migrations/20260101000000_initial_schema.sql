-- ---------------------------------------------------------------------------
-- LifeOS · initial schema
--
-- Only entities that are ALLOWED to leave the device have a table here.
-- Mail bodies, browser history, financial transactions, AI memories, raw
-- upstream payloads, connector credentials and the audit log deliberately
-- have no cloud counterpart: they are locked to the device in
-- packages/core/src/privacy.ts and there must be nowhere for them to go.
--
-- Every table:
--   * is keyed by the same id the local store uses (idempotent sync)
--   * carries user_id for row level security
--   * carries updated_at, which drives incremental pull
--   * keeps source/external_id so a re-import cannot duplicate rows
-- ---------------------------------------------------------------------------

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

comment on function public.set_updated_at is
  'Keeps updated_at authoritative server-side so incremental sync cannot be fooled by a wrong client clock.';

-- ---------------------------------------------------------------------------
-- Profile
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  locale text not null default 'de-DE',
  timezone text not null default 'Europe/Berlin',
  -- Mirrors the local privacy settings so a second device starts consistent.
  cloud_sync_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------

create table if not exists public.projects (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text,
  status text not null default 'active'
    check (status in ('idea', 'active', 'paused', 'done', 'archived')),
  color text,
  started_at timestamptz,
  target_date date,
  completed_at timestamptz,
  tags text[] not null default '{}',
  repository_url text,
  vault_folder text,
  privacy_scope text not null default 'cloud-synced',
  source text not null default 'lifeos',
  external_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_user_updated_idx on public.projects (user_id, updated_at desc);
create unique index if not exists projects_source_external_idx
  on public.projects (user_id, source, external_id)
  where external_id is not null;

-- ---------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------

create table if not exists public.tasks (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  notes text,
  status text not null default 'todo'
    check (status in ('inbox', 'todo', 'in-progress', 'blocked', 'done', 'cancelled')),
  priority text not null default 'none'
    check (priority in ('none', 'low', 'medium', 'high', 'critical')),
  due_at timestamptz,
  scheduled_for date,
  completed_at timestamptz,
  estimate_minutes integer check (estimate_minutes is null or estimate_minutes > 0),
  project_id text references public.projects (id) on delete set null,
  tags text[] not null default '{}',
  origin_entity text,
  origin_entity_id text,
  privacy_scope text not null default 'cloud-synced',
  source text not null default 'lifeos',
  external_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tasks_user_updated_idx on public.tasks (user_id, updated_at desc);
create index if not exists tasks_user_status_idx on public.tasks (user_id, status)
  where status in ('inbox', 'todo', 'in-progress', 'blocked');
create index if not exists tasks_user_due_idx on public.tasks (user_id, due_at);

-- ---------------------------------------------------------------------------
-- Events — the cross-domain timeline spine
-- ---------------------------------------------------------------------------

create table if not exists public.events (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null,
  source_account_id text,
  external_id text,
  event_type text not null,
  title text not null,
  description text,
  occurred_at timestamptz not null,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  tags text[] not null default '{}',
  privacy_scope text not null default 'cloud-synced',
  privacy_flags text[] not null default '{}',
  related_entity text,
  related_entity_id text,
  raw_payload_hash text,
  imported_at timestamptz,
  last_synced_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Sensitive rows must never reach the cloud; enforced in the database too,
  -- not just in the client, so a client bug cannot leak them.
  constraint events_no_sensitive check (privacy_scope <> 'sensitive')
);

create index if not exists events_user_occurred_idx on public.events (user_id, occurred_at desc);
create index if not exists events_user_updated_idx on public.events (user_id, updated_at desc);
create index if not exists events_user_source_idx on public.events (user_id, source);
create unique index if not exists events_source_external_idx
  on public.events (user_id, source, external_id)
  where external_id is not null;

-- ---------------------------------------------------------------------------
-- Metric samples
-- ---------------------------------------------------------------------------

create table if not exists public.metric_samples (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  metric_type text not null,
  value double precision not null,
  unit text not null,
  measured_at timestamptz not null,
  confidence text not null default 'reported'
    check (confidence in ('measured', 'reported', 'estimated', 'derived')),
  source text not null,
  source_account_id text,
  external_id text,
  privacy_scope text not null default 'cloud-synced',
  raw_payload_hash text,
  imported_at timestamptz,
  last_synced_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint metric_samples_no_sensitive check (privacy_scope <> 'sensitive')
);

create index if not exists metric_samples_user_type_time_idx
  on public.metric_samples (user_id, metric_type, measured_at desc);
create index if not exists metric_samples_user_updated_idx
  on public.metric_samples (user_id, updated_at desc);
create unique index if not exists metric_samples_source_external_idx
  on public.metric_samples (user_id, source, external_id)
  where external_id is not null;

-- ---------------------------------------------------------------------------
-- Document index — METADATA ONLY. No file contents, no absolute paths.
-- ---------------------------------------------------------------------------

create table if not exists public.document_index (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  path text not null,
  title text not null,
  kind text not null,
  mime_type text,
  size_bytes bigint,
  tags text[] not null default '{}',
  checksum text not null,
  modified_at timestamptz not null,
  local_only boolean not null default true,
  extracted_text_available boolean not null default false,
  thumbnail_available boolean not null default false,
  word_count integer,
  backlinks text[] not null default '{}',
  privacy_scope text not null default 'local-only',
  source text not null,
  external_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Belt and braces: the columns for excerpt, frontmatter and absolute_path
  -- do not exist, so there is nowhere for note contents to land.
  constraint document_index_no_sensitive check (privacy_scope <> 'sensitive')
);

create index if not exists document_index_user_modified_idx
  on public.document_index (user_id, modified_at desc);
create index if not exists document_index_user_updated_idx
  on public.document_index (user_id, updated_at desc);
create unique index if not exists document_index_user_path_idx
  on public.document_index (user_id, source, path);

-- ---------------------------------------------------------------------------
-- Calendar events
-- ---------------------------------------------------------------------------

create table if not exists public.calendar_events (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  calendar_id text not null,
  calendar_name text,
  title text not null,
  location text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  time_zone text,
  status text not null default 'confirmed'
    check (status in ('confirmed', 'tentative', 'cancelled')),
  busy boolean not null default true,
  recurring_event_id text,
  attendee_count integer not null default 0,
  conference_url text,
  html_link text,
  writable boolean not null default false,
  tags text[] not null default '{}',
  privacy_scope text not null default 'cloud-synced',
  source text not null,
  source_account_id text,
  external_id text,
  raw_payload_hash text,
  imported_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint calendar_events_time_order check (ends_at >= starts_at)
);

create index if not exists calendar_events_user_start_idx
  on public.calendar_events (user_id, starts_at);
create index if not exists calendar_events_user_updated_idx
  on public.calendar_events (user_id, updated_at desc);
create unique index if not exists calendar_events_source_external_idx
  on public.calendar_events (user_id, source, external_id)
  where external_id is not null;

-- ---------------------------------------------------------------------------
-- Development activity
-- ---------------------------------------------------------------------------

create table if not exists public.development_activity (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null
    check (kind in ('commit', 'pull-request', 'issue', 'review-request', 'workflow-run', 'release', 'deployment')),
  repository text not null,
  title text not null,
  number integer,
  state text,
  conclusion text not null default 'unknown'
    check (conclusion in ('success', 'failure', 'pending', 'cancelled', 'unknown')),
  branch text,
  url text,
  occurred_at timestamptz not null,
  additions integer,
  deletions integer,
  environment text,
  privacy_scope text not null default 'cloud-synced',
  source text not null,
  source_account_id text,
  external_id text,
  raw_payload_hash text,
  imported_at timestamptz,
  last_synced_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists development_user_occurred_idx
  on public.development_activity (user_id, occurred_at desc);
create index if not exists development_user_updated_idx
  on public.development_activity (user_id, updated_at desc);
create unique index if not exists development_source_external_idx
  on public.development_activity (user_id, source, external_id)
  where external_id is not null;

-- ---------------------------------------------------------------------------
-- Habits, habit entries and goals
-- ---------------------------------------------------------------------------

create table if not exists public.habits (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text,
  cadence text not null default 'daily'
    check (cadence in ('daily', 'weekly', 'monthly', 'custom')),
  target_count integer not null default 1 check (target_count > 0),
  linked_metric_type text,
  linked_metric_threshold double precision,
  active boolean not null default true,
  color text,
  tags text[] not null default '{}',
  privacy_scope text not null default 'cloud-synced',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists habits_user_updated_idx on public.habits (user_id, updated_at desc);

create table if not exists public.habit_entries (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  habit_id text not null references public.habits (id) on delete cascade,
  date date not null,
  count integer not null default 1 check (count >= 0),
  note text,
  privacy_scope text not null default 'cloud-synced',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, habit_id, date)
);

create index if not exists habit_entries_user_date_idx on public.habit_entries (user_id, date desc);
create index if not exists habit_entries_user_updated_idx on public.habit_entries (user_id, updated_at desc);

create table if not exists public.goals (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  description text,
  horizon text not null default 'quarter'
    check (horizon in ('week', 'month', 'quarter', 'year', 'life')),
  target_value double precision,
  current_value double precision,
  unit text,
  linked_metric_type text,
  project_id text references public.projects (id) on delete set null,
  due_date date,
  achieved_at timestamptz,
  vault_path text,
  tags text[] not null default '{}',
  privacy_scope text not null default 'cloud-synced',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists goals_user_updated_idx on public.goals (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Daily summaries — headline only; the AI narrative stays on the device.
-- ---------------------------------------------------------------------------

create table if not exists public.daily_summaries (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  headline text not null,
  highlights text[] not null default '{}',
  metrics jsonb not null default '{}'::jsonb,
  event_count integer not null default 0,
  tasks_completed integer not null default 0,
  privacy_scope text not null default 'cloud-synced',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, date)
);

create index if not exists daily_summaries_user_date_idx on public.daily_summaries (user_id, date desc);
create index if not exists daily_summaries_user_updated_idx on public.daily_summaries (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Automations — rules only, never the data they act on.
-- ---------------------------------------------------------------------------

create table if not exists public.automations (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text not null default '',
  enabled boolean not null default false,
  trigger jsonb not null,
  actions jsonb not null,
  requires_confirmation boolean not null default false,
  requires_ai boolean not null default false,
  ai_approved boolean not null default false,
  last_run_at timestamptz,
  last_run_status text check (last_run_status in ('success', 'failed', 'skipped')),
  last_run_message text,
  run_count integer not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- An AI automation cannot be enabled before it has been approved.
  constraint automations_ai_needs_approval
    check (not (enabled and requires_ai and not ai_approved))
);

create index if not exists automations_user_updated_idx on public.automations (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- OAuth exchange state — short lived, used only by the edge function.
-- ---------------------------------------------------------------------------

create table if not exists public.oauth_states (
  state text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  connector_id text not null,
  redirect_uri text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes')
);

create index if not exists oauth_states_expiry_idx on public.oauth_states (expires_at);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------

do $$
declare
  target text;
begin
  foreach target in array array[
    'profiles', 'projects', 'tasks', 'events', 'metric_samples', 'document_index',
    'calendar_events', 'development_activity', 'habits', 'habit_entries', 'goals',
    'daily_summaries', 'automations'
  ]
  loop
    execute format('drop trigger if exists set_updated_at on public.%I;', target);
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function public.set_updated_at();',
      target
    );
  end loop;
end;
$$;
