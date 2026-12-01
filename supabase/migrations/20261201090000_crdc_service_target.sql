-- Service-time target from the center's procedural guide: services take about 10 to 30 days.
-- The team adopted 30 days as the target and 20 days as the early warning (decision 2026-12-01),
-- to be reviewed after the first three months of real operation.
--
-- Center time (what the target measures)
--  * From the item's first SUBMITTED history row (else its creation), as in the dashboard's
--    turnaround, to its first COMPLETED or DELIVERED history row;
--    for an open item, to now.
--  * Minus the time the item waited on the researcher:
--      - PAYMENT_ORDER until the researcher submitted the receipt (payments.submitted_by_researcher_at,
--        when it falls inside that stint); the treasury's review after that is center time.
--        Without a submission time the whole PAYMENT_ORDER stint counts as researcher time.
--      - REVISIONS, in full.
--  * Open items include those now waiting on the researcher; their clock is paused, not reset.
--
-- Thresholds live only in private.service_target(); every function and the portal read them from
-- there (the portal through the functions' output), so changing the target is one edit.
--
-- An open item now waiting on the researcher has its clock paused. It is reported as 'paused'
-- rather than as a warning, because the assigned staff member cannot act on it.
--
-- 0. private.service_target(): the target and warning days.
-- 1. private.item_center_days(ids): the calculation, in one place. Not exposed through the API.
-- 2. crdc.get_item_center_days(ids): for staff screens and Murshid. SECURITY INVOKER, so the
--    caller's RLS first decides which of the requested items they may see at all.
-- 3. crdc.get_service_target_summary(p_days): aggregate-only, admin and viewer, like
--    crdc.get_analytics_dashboard. No researcher identity and no per-case identifiers.

create or replace function private.service_target(out target_days integer, out warning_days integer)
language sql
immutable
set search_path = ''
as $$ select 30, 20 $$;

revoke all on function private.service_target() from public, anon;
grant execute on function private.service_target() to authenticated;

create or replace function private.item_center_days(p_item_ids bigint[])
returns table (item_id bigint, service_id smallint, is_open boolean, center_days numeric,
               waiting_on_researcher boolean, target_level text)
language sql
stable
security definer
set search_path = ''
as $$
  with itm as (
    select i.item_id, f.service_id, i.payment_id,
           cs.code as current_code,
           -- Same start as the dashboard's turnaround: the first SUBMITTED row, else creation.
           coalesce((select min(h.changed_at) from crdc.request_status_history h
                      join crdc.request_statuses s on s.status_id = h.status_id
                     where h.item_id = i.item_id and s.code = 'SUBMITTED'), i.created_at) as created_at,
           (select min(h.changed_at) from crdc.request_status_history h
             join crdc.request_statuses s on s.status_id = h.status_id
            where h.item_id = i.item_id and s.code in ('COMPLETED', 'DELIVERED')) as done_at
    from crdc.request_items i
    join crdc.fee_schedule f on f.fee_id = i.fee_id
    join crdc.request_statuses cs on cs.status_id = i.status_id
    where i.item_id = any(p_item_ids)
  ),
  stints as (
    select h.item_id, s.code, h.changed_at,
           lead(h.changed_at) over (partition by h.item_id order by h.changed_at, h.history_id) as left_at
    from crdc.request_status_history h
    join crdc.request_statuses s on s.status_id = h.status_id
    where h.item_id = any(p_item_ids)
  ),
  waits as (
    select st.item_id,
           sum(greatest(extract(epoch from (
             least(
               case when st.code = 'PAYMENT_ORDER'
                         and p.submitted_by_researcher_at > st.changed_at
                         and p.submitted_by_researcher_at < coalesce(st.left_at, now())
                    then p.submitted_by_researcher_at
                    else coalesce(st.left_at, now()) end,
               coalesce(itm.done_at, now()))
             - st.changed_at)), 0)) / 86400.0 as wait_days
    from stints st
    join itm on itm.item_id = st.item_id
    left join crdc.payments p on p.payment_id = itm.payment_id
    where st.code in ('PAYMENT_ORDER', 'REVISIONS')
      and st.changed_at < coalesce(itm.done_at, now())
    group by st.item_id
  )
  , calc as (
    select itm.item_id, itm.service_id, itm.done_at is null as is_open,
           round(greatest(extract(epoch from (coalesce(itm.done_at, now()) - itm.created_at)) / 86400.0
                          - coalesce(w.wait_days, 0), 0)::numeric, 1) as center_days,
           itm.done_at is null and (
             itm.current_code = 'REVISIONS'
             or (itm.current_code = 'PAYMENT_ORDER' and p.submitted_by_researcher_at is null)
           ) as waiting_on_researcher
    from itm
    left join waits w on w.item_id = itm.item_id
    left join crdc.payments p on p.payment_id = itm.payment_id
  )
  select c.item_id, c.service_id, c.is_open, c.center_days, c.waiting_on_researcher,
         case
           when not c.is_open then null
           when c.waiting_on_researcher then case when c.center_days > t.warning_days then 'paused' else 'ok' end
           when c.center_days > t.target_days then 'overdue'
           when c.center_days > t.warning_days then 'warning'
           else 'ok'
         end
  from calc c cross join private.service_target() t;
$$;

revoke all on function private.item_center_days(bigint[]) from public, anon, authenticated;

create or replace function crdc.get_item_center_days(p_item_ids bigint[])
returns table (item_id bigint, is_open boolean, center_days numeric, target_level text,
               target_days integer, warning_days integer)
language sql
stable
security invoker
set search_path = ''
as $$
  -- Only items the caller can already read under RLS reach the calculation.
  select d.item_id, d.is_open, d.center_days, d.target_level, t.target_days, t.warning_days
  from private.item_center_days(array(
    select i.item_id from crdc.request_items i where i.item_id = any(p_item_ids)
  )) d
  cross join private.service_target() t;
$$;

revoke all on function crdc.get_item_center_days(bigint[]) from public, anon;
grant execute on function crdc.get_item_center_days(bigint[]) to authenticated;
-- The invoker wrapper is the only caller of the private calculation.
grant execute on function private.item_center_days(bigint[]) to authenticated;

create or replace function crdc.get_service_target_summary(p_days integer default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_target integer;
  c_warning integer;
begin
  if (select private.current_crdc_staff_role()) is null
     or (select private.current_crdc_staff_role()) not in ('admin', 'viewer') then
    raise exception 'Admin or viewer role required' using errcode = '42501';
  end if;
  if p_days is not null and p_days not between 1 and 3650 then
    raise exception 'p_days must be NULL or between 1 and 3650' using errcode = '22023';
  end if;
  select t.target_days, t.warning_days into c_target, c_warning from private.service_target() t;

  return (
    with d as (
      select d.*,
             (p_days is null or sr.created_at >= now() - make_interval(days => p_days)) as in_window
      from private.item_center_days(array(select i.item_id from crdc.request_items i)) d
      join crdc.request_items i on i.item_id = d.item_id
      join crdc.service_requests sr on sr.request_id = i.request_id
    ),
    -- Completed items follow p_days like the rest of the dashboard; open items are always counted,
    -- because an old request still open is exactly what a short window must not hide.
    done as (select * from d where not is_open and in_window),
    open_items as (select * from d where is_open)
    select jsonb_build_object(
      'target_days', c_target,
      'warning_days', c_warning,
      'completed_count', (select count(*) from done),
      'on_time_count', (select count(*) from done where center_days <= c_target),
      'on_time_rate', (select round(100.0 * count(*) filter (where center_days <= c_target) / nullif(count(*), 0), 1) from done),
      'open_count', (select count(*) from open_items),
      'open_warning_count', (select count(*) from open_items where target_level = 'warning'),
      'open_overdue_count', (select count(*) from open_items where target_level = 'overdue'),
      'open_paused_count', (select count(*) from open_items where target_level = 'paused'),
      -- Workload balance per operational role with two or more active members: items assigned in
      -- the window, as sorted counts with no names or staff ids.
      'workload_balance', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'role', r.role,
          'staff_count', r.staff_count,
          'assigned_count', r.assigned_count,
          'top_share', round(100.0 * r.counts[1] / nullif(r.assigned_count, 0), 1),
          'counts', to_jsonb(r.counts)
        ) order by r.role), '[]'::jsonb)
        from (
          select su.role, count(*)::int as staff_count, sum(coalesce(a.n, 0))::int as assigned_count,
                 array_agg(coalesce(a.n, 0)::int order by coalesce(a.n, 0) desc) as counts
          from crdc.staff_users su
          left join (
            select i.assigned_staff_id, count(*) as n
            from crdc.request_items i
            join crdc.service_requests sr on sr.request_id = i.request_id
            where i.assigned_staff_id is not null
              and (p_days is null or sr.created_at >= now() - make_interval(days => p_days))
            group by i.assigned_staff_id
          ) a on a.assigned_staff_id = su.staff_id
          where su.is_active and su.role not in ('admin', 'viewer', 'cashier')
          group by su.role
          having count(*) >= 2
        ) r
      ),
      'by_service', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'service_id', s.service_id,
          'name_ar', s.name_ar,
          'name_en', s.name_en,
          'completed_count', coalesce(x.completed, 0),
          'on_time_rate', x.rate,
          'open_overdue_count', coalesce(o.overdue, 0)
        ) order by s.service_id), '[]'::jsonb)
        from crdc.services s
        left join (select service_id, count(*) as completed,
                          round(100.0 * count(*) filter (where center_days <= c_target) / nullif(count(*), 0), 1) as rate
                   from done group by service_id) x on x.service_id = s.service_id
        left join (select service_id, count(*) filter (where target_level = 'overdue') as overdue
                   from open_items group by service_id) o on o.service_id = s.service_id
        where s.is_active
      )
    )
  );
end;
$$;

revoke all on function crdc.get_service_target_summary(integer) from public, anon;
grant execute on function crdc.get_service_target_summary(integer) to authenticated;
