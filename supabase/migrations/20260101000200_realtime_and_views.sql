-- ---------------------------------------------------------------------------
-- LifeOS · realtime and convenience views
--
-- Realtime is enabled only for the small, frequently-changing tables the
-- mobile PWA actually watches. Broadcasting the whole schema would be both
-- wasteful and a wider exposure surface than necessary.
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end;
$$;

do $$
declare
  target text;
begin
  foreach target in array array['tasks', 'calendar_events', 'daily_summaries']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = target
    ) then
      execute format('alter publication supabase_realtime add table public.%I;', target);
    end if;
  end loop;
end;
$$;

-- Realtime respects RLS when replica identity is full, so a change payload
-- can never reach a client that could not have selected the row.
alter table public.tasks replica identity full;
alter table public.calendar_events replica identity full;
alter table public.daily_summaries replica identity full;

-- ---------------------------------------------------------------------------
-- Views used by the mobile dashboard
-- ---------------------------------------------------------------------------

create or replace view public.open_tasks_view
with (security_invoker = true)
as
select
  id,
  user_id,
  title,
  status,
  priority,
  due_at,
  scheduled_for,
  project_id,
  tags,
  updated_at
from public.tasks
where status in ('inbox', 'todo', 'in-progress', 'blocked');

comment on view public.open_tasks_view is
  'Open tasks only. security_invoker keeps the caller''s RLS policies in force.';

create or replace view public.daily_metric_totals
with (security_invoker = true)
as
select
  user_id,
  metric_type,
  (measured_at at time zone 'UTC')::date as day,
  sum(value) as total,
  avg(value) as average,
  count(*) as sample_count,
  max(unit) as unit
from public.metric_samples
group by user_id, metric_type, (measured_at at time zone 'UTC')::date;

comment on view public.daily_metric_totals is
  'Server-side daily rollup. The client still aggregates locally in the user''s own timezone; this exists for cheap mobile reads.';

grant select on public.open_tasks_view to authenticated;
grant select on public.daily_metric_totals to authenticated;
