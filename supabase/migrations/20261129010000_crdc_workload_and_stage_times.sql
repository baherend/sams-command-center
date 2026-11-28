-- Two admin aids, both aggregate-only (no researcher identity, no per-case identifiers):
--
-- 1. crdc.get_staff_workload(): open items per active reviewer/statistician, so the admin can
--    see who is already loaded while assigning. Admin only.
-- 2. crdc.get_stage_durations(p_days): how long items spend in each workflow stage, so management
--    can see where requests wait (payment, review, revisions...) rather than only the total
--    turnaround. Admin and viewer, like crdc.get_analytics_dashboard.
--
-- Definitions
--  * Open item: assigned to the staff member, status not COMPLETED or DELIVERED.
--  * A stint is the time between a history row and the item's next history row. Only finished
--    stints count towards the per-stage duration (median and average, in days).
--  * Items now waiting in a stage are reported separately (count and median wait so far), so a
--    stage where items are stuck is not hidden by the fact that they have not left it yet.
--  * DELIVERED is terminal and is not reported. p_days filters by the request's created_at,
--    as in the analytics dashboard.

create or replace function crdc.get_staff_workload()
returns table (staff_id uuid, open_items integer, revisions_items integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select private.current_crdc_staff_role()) is distinct from 'admin' then
    raise exception 'Admin role required' using errcode = '42501';
  end if;
  return query
    select su.staff_id,
           count(i.item_id) filter (where st.code not in ('COMPLETED', 'DELIVERED'))::integer,
           count(i.item_id) filter (where st.code = 'REVISIONS')::integer
    from crdc.staff_users su
    left join crdc.request_items i on i.assigned_staff_id = su.staff_id
    left join crdc.request_statuses st on st.status_id = i.status_id
    where su.is_active and su.role in ('reviewer', 'statistician')
    group by su.staff_id;
end;
$$;

revoke all on function crdc.get_staff_workload() from public, anon;
grant execute on function crdc.get_staff_workload() to authenticated;

create or replace function crdc.get_stage_durations(p_days integer default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select private.current_crdc_staff_role()) is null
     or (select private.current_crdc_staff_role()) not in ('admin', 'viewer') then
    raise exception 'Admin or viewer role required' using errcode = '42501';
  end if;
  if p_days is not null and p_days not between 1 and 3650 then
    raise exception 'p_days must be NULL or between 1 and 3650' using errcode = '22023';
  end if;

  return (
    with itm as (
      select i.item_id, i.status_id
      from crdc.request_items i
      join crdc.service_requests sr on sr.request_id = i.request_id
      where p_days is null or sr.created_at >= now() - make_interval(days => p_days)
    ),
    stints as (
      select h.item_id, h.status_id, h.changed_at,
             lead(h.changed_at) over (partition by h.item_id order by h.changed_at, h.history_id) as left_at
      from crdc.request_status_history h
      join itm on itm.item_id = h.item_id
    ),
    finished as (
      select status_id, extract(epoch from (left_at - changed_at)) / 86400.0 as days
      from stints where left_at is not null
    ),
    -- The open stint of each item: its latest history row, if it matches the item's current status.
    waiting as (
      select s.status_id, extract(epoch from (now() - s.changed_at)) / 86400.0 as days
      from stints s
      join itm on itm.item_id = s.item_id and itm.status_id = s.status_id
      where s.left_at is null
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'status_code', st.code,
      'status_name_ar', st.name_ar,
      'status_name_en', st.name_en,
      'finished_count', coalesce(f.n, 0),
      'median_days', f.median_days,
      'avg_days', f.avg_days,
      'waiting_count', coalesce(w.n, 0),
      'waiting_median_days', w.median_days
    ) order by st.sort_order), '[]'::jsonb)
    from crdc.request_statuses st
    left join (
      select status_id, count(*) as n,
             round((percentile_cont(0.5) within group (order by greatest(days, 0)))::numeric, 1) as median_days,
             round(avg(greatest(days, 0))::numeric, 1) as avg_days
      from finished group by status_id
    ) f on f.status_id = st.status_id
    left join (
      select status_id, count(*) as n,
             round((percentile_cont(0.5) within group (order by greatest(days, 0)))::numeric, 1) as median_days
      from waiting group by status_id
    ) w on w.status_id = st.status_id
    where st.code <> 'DELIVERED'
  );
end;
$$;

revoke all on function crdc.get_stage_durations(integer) from public, anon;
grant execute on function crdc.get_stage_durations(integer) to authenticated;
