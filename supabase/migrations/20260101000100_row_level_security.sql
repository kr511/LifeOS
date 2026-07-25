-- ---------------------------------------------------------------------------
-- LifeOS · row level security
--
-- LifeOS is single-user, but RLS is not optional: the anon key ships inside
-- the client bundle and is therefore public. RLS is the only thing standing
-- between that public key and the data.
--
-- Policy shape, applied uniformly:
--   * RLS enabled AND forced (so even the table owner is subject to it)
--   * separate policies per command, all scoped to auth.uid() = user_id
--   * `to authenticated` — the anon role gets nothing at all
--   * WITH CHECK on insert/update so a row cannot be written into another
--     user's namespace
-- ---------------------------------------------------------------------------

-- Profiles are keyed by the user id itself.
alter table public.profiles enable row level security;
alter table public.profiles force row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete to authenticated
  using ((select auth.uid()) = id);

-- Every other table follows the identical user_id pattern.
do $$
declare
  target text;
begin
  foreach target in array array[
    'projects', 'tasks', 'events', 'metric_samples', 'document_index',
    'calendar_events', 'development_activity', 'habits', 'habit_entries',
    'goals', 'daily_summaries', 'automations', 'oauth_states'
  ]
  loop
    execute format('alter table public.%I enable row level security;', target);
    execute format('alter table public.%I force row level security;', target);

    execute format('drop policy if exists "%s_select_own" on public.%I;', target, target);
    execute format(
      'create policy "%s_select_own" on public.%I
         for select to authenticated
         using ((select auth.uid()) = user_id);',
      target, target
    );

    execute format('drop policy if exists "%s_insert_own" on public.%I;', target, target);
    execute format(
      'create policy "%s_insert_own" on public.%I
         for insert to authenticated
         with check ((select auth.uid()) = user_id);',
      target, target
    );

    execute format('drop policy if exists "%s_update_own" on public.%I;', target, target);
    execute format(
      'create policy "%s_update_own" on public.%I
         for update to authenticated
         using ((select auth.uid()) = user_id)
         with check ((select auth.uid()) = user_id);',
      target, target
    );

    execute format('drop policy if exists "%s_delete_own" on public.%I;', target, target);
    execute format(
      'create policy "%s_delete_own" on public.%I
         for delete to authenticated
         using ((select auth.uid()) = user_id);',
      target, target
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
--
-- Default privileges in Supabase give both anon and authenticated broad table
-- access; RLS then filters rows. Revoking anon entirely means an unauthenticated
-- request fails at the permission layer rather than relying on RLS alone.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  revoke all on tables from anon;

-- ---------------------------------------------------------------------------
-- Housekeeping
-- ---------------------------------------------------------------------------

create or replace function public.purge_expired_oauth_states()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from public.oauth_states where expires_at < now();
  get diagnostics removed = row_count;
  return removed;
end;
$$;

comment on function public.purge_expired_oauth_states is
  'Deletes OAuth handshake state older than its expiry. Safe to call from a scheduled job.';

-- ---------------------------------------------------------------------------
-- Full deletion — the user must be able to erase everything in one call.
-- ---------------------------------------------------------------------------

create or replace function public.delete_all_my_data()
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  result jsonb := '{}'::jsonb;
  target text;
  removed integer;
begin
  if uid is null then
    raise exception 'Nicht angemeldet';
  end if;

  foreach target in array array[
    'events', 'metric_samples', 'document_index', 'calendar_events',
    'development_activity', 'habit_entries', 'habits', 'goals', 'tasks',
    'projects', 'daily_summaries', 'automations', 'oauth_states'
  ]
  loop
    execute format('delete from public.%I where user_id = $1;', target) using uid;
    get diagnostics removed = row_count;
    result := result || jsonb_build_object(target, removed);
  end loop;

  return result;
end;
$$;

comment on function public.delete_all_my_data is
  'Removes every cloud row belonging to the caller. Local data is untouched — the desktop remains the source of truth.';
