-- Two admin aids, both aggregate-only (no researcher identity, no per-case identifiers):
--
-- 1. crdc.get_staff_workload(): open items per active reviewer/statistician, so the admin can
--    see who is already loaded while assigning. Admin only.
-- 2. crdc.get_stage_durations(p_days): how long items spend in each workflow stage, so management
--    can see where requests wait (payment, review, revisions...) rather than only the total
--    turnaround. Admin and viewer, like crdc.get_analytics_dashboard.
--
-- Definitions
--  * Open item: assigned to the staff member and workable now (PAID, IN_PROGRESS or REVISIONS).
--    Items still waiting for payment are not counted: the staff member cannot act on them yet.
--  * A stint is the time between a history row and the item's next history row. Only finished
--    stints count towards the per-stage duration (median and average, in days).
--  * Items now waiting in a stage are reported separately (count and median wait so far), so a
--    stage where items are stuck is not hidden by the fact that they have not left it yet.
--  * p_days filters finished stints by the request's created_at, as in the analytics dashboard.
--    Items waiting now are always counted whatever p_days is: an old request still stuck is
--    exactly what a short window must not hide.
--  * PAYMENT_ORDER mixes two waits: the researcher paying and uploading the receipt, then the
--    treasury reviewing it. When the receipt's submission time falls inside the stint, the
--    stint is split at that moment and both medians are returned (researcher_median_days,
--    treasury_median_days). A rejected-then-resubmitted receipt counts from the last submission.
--  * DELIVERED is terminal and is not reported.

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
           count(i.item_id) filter (where st.code in ('PAID', 'IN_PROGRESS', 'REVISIONS'))::integer,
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
      select i.item_id, i.status_id, i.payment_id,
             (p_days is null or sr.created_at >= now() - make_interval(days => p_days)) as in_window
      from crdc.request_items i
      join crdc.service_requests sr on sr.request_id = i.request_id
    ),
    stints as (
      select h.item_id, h.status_id, h.changed_at,
             lead(h.changed_at) over (partition by h.item_id order by h.changed_at, h.history_id) as left_at
      from crdc.request_status_history h
      join itm on itm.item_id = h.item_id
    ),
    finished as (
      select s.status_id, s.changed_at, s.left_at, itm.payment_id,
             extract(epoch from (s.left_at - s.changed_at)) / 86400.0 as days
      from stints s
      join itm on itm.item_id = s.item_id
      where s.left_at is not null and itm.in_window
    ),
    -- The open stint of each item: its latest history row, if it matches the item's current status.
    waiting as (
      select s.status_id, extract(epoch from (now() - s.changed_at)) / 86400.0 as days
      from stints s
      join itm on itm.item_id = s.item_id and itm.status_id = s.status_id
      where s.left_at is null
    ),
    payment_split as (
      select extract(epoch from (p.submitted_by_researcher_at - f.changed_at)) / 86400.0 as researcher_days,
             extract(epoch from (f.left_at - p.submitted_by_researcher_at)) / 86400.0 as treasury_days
      from finished f
      join crdc.request_statuses st on st.status_id = f.status_id and st.code = 'PAYMENT_ORDER'
      join crdc.payments p on p.payment_id = f.payment_id
      where p.submitted_by_researcher_at between f.changed_at and f.left_at
    ),
    split_summary as (
      select count(*) as n,
             round((percentile_cont(0.5) within group (order by greatest(researcher_days, 0)))::numeric, 1) as researcher_median_days,
             round((percentile_cont(0.5) within group (order by greatest(treasury_days, 0)))::numeric, 1) as treasury_median_days
      from payment_split
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'status_code', st.code,
      'status_name_ar', st.name_ar,
      'status_name_en', st.name_en,
      'finished_count', coalesce(f.n, 0),
      'median_days', f.median_days,
      'avg_days', f.avg_days,
      'waiting_count', coalesce(w.n, 0),
      'waiting_median_days', w.median_days,
      'split_count', case when st.code = 'PAYMENT_ORDER' then (select n from split_summary) end,
      'researcher_median_days', case when st.code = 'PAYMENT_ORDER' then (select researcher_median_days from split_summary) end,
      'treasury_median_days', case when st.code = 'PAYMENT_ORDER' then (select treasury_median_days from split_summary) end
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
