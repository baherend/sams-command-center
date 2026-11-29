-- Skip status emails that were not sent within 48 hours of the status change.
--
-- 20261128200000 queues an email for every researcher-facing status change. If that migration is
-- deployed before the sender function is switched on, or the email provider is down for days, the
-- queue would later go out as a burst of stale news. From now on, rows older than 48 hours are
-- marked skipped (with a reason) and never claimed.
--
-- A skipped row never becomes sent. A row is only skipped when it is unclaimed or its claim is older
-- than 10 minutes, so a normal send is never skipped mid-flight. If a send does run past 10 minutes
-- and the row is skipped meanwhile, finish_status_email returns without an error and the row stays
-- skipped; when the provider had accepted the email, that fact is appended to last_error.

alter table crdc.notification_outbox add column if not exists skipped_at timestamptz;
comment on column crdc.notification_outbox.skipped_at is
  'Set when the email was not sent within 48 hours of the status change; a skipped row is never claimed or marked sent.';
comment on column crdc.notification_outbox.created_at is
  'When the status changed (request_status_history.changed_at) or, for other sources, when the row was queued. The 48-hour skip counts from here.';

drop index if exists crdc.notification_outbox_pending;
create index notification_outbox_pending on crdc.notification_outbox (outbox_id)
  where sent_at is null and skipped_at is null;

-- Queue with the time of the status change itself, so the 48 hours count from the change (historical
-- or back-dated history rows are skipped, never emailed). A queueing failure must never block the
-- status change, so it is reported as a warning instead.
create or replace function crdc.queue_status_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_request bigint;
begin
  select s.code into v_code from crdc.request_statuses s where s.status_id = new.status_id;
  if coalesce(v_code, '') not in ('PAYMENT_ORDER', 'REVISIONS', 'COMPLETED', 'DELIVERED') then
    return new;
  end if;
  begin
    select i.request_id into v_request from crdc.request_items i where i.item_id = new.item_id;
    insert into crdc.notification_outbox (history_id, item_id, request_id, event, created_at)
    values (new.history_id, new.item_id, v_request, v_code, coalesce(new.changed_at, now()))
    on conflict (history_id) do nothing;
  exception when others then
    raise warning 'status email not queued for history %: %', new.history_id, sqlerrm;
  end;
  return new;
end $$;
revoke execute on function crdc.queue_status_email() from public, anon, authenticated;

create or replace function crdc.claim_status_emails(p_limit integer default 20)
returns table (outbox_id bigint, event text, request_id bigint, recipient text,
               service_ar text, service_en text, attempts smallint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  -- Skip stale rows in bounded batches (500 per run), keeping any earlier error text.
  update crdc.notification_outbox o
  set skipped_at = now(), claimed_at = null,
      last_error = left('Skipped (48h): ' || coalesce(o.last_error, ''), 500)
  where o.outbox_id in (
    select s.outbox_id from crdc.notification_outbox s
    where s.sent_at is null and s.skipped_at is null
      and s.created_at < now() - interval '48 hours'
      and (s.claimed_at is null or s.claimed_at < now() - interval '10 minutes')
    order by s.outbox_id
    limit 500
    for update skip locked
  );
  return query
  with picked as (
    select o.outbox_id from crdc.notification_outbox o
where o.sent_at is null and o.skipped_at is null and o.attempts < 5
   and o.created_at >= now() - interval '48 hours'
    and (o.claimed_at is null or o.claimed_at < now() - interval '10 minutes')
    order by o.outbox_id
    limit p_limit
    for update skip locked
  ), claimed as (
    update crdc.notification_outbox o
    set claimed_at = now(), attempts = o.attempts + 1
    from picked where o.outbox_id = picked.outbox_id
    returning o.outbox_id, o.event, o.request_id, o.item_id, o.attempts
  )
  select c.outbox_id, c.event, c.request_id, r.email, s.name_ar, s.name_en, c.attempts
  from claimed c
  join crdc.request_items i on i.item_id = c.item_id
  join crdc.services s on s.service_id = i.service_id
  join crdc.service_requests sr on sr.request_id = c.request_id
  join crdc.researchers r on r.researcher_id = sr.researcher_id
  order by c.outbox_id;
end $$;

create or replace function crdc.finish_status_email(p_outbox_id bigint, p_error text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update crdc.notification_outbox o
  set sent_at    = case when p_error is null then now() end,
      last_error = left(p_error, 500),
      claimed_at = null
  where o.outbox_id = p_outbox_id and o.sent_at is null and o.skipped_at is null;
  if found then
    return;
  end if;
  -- Skipped while it was being sent: no error, and the row stays skipped (never sent).
  -- If the provider had accepted it, record that in last_error so the log does not hide it.
  if exists (select 1 from crdc.notification_outbox o
             where o.outbox_id = p_outbox_id and o.sent_at is null and o.skipped_at is not null) then
    if p_error is null then
      update crdc.notification_outbox o
      set last_error = left(coalesce(o.last_error, '') || ' | provider accepted the send after the skip', 500)
      where o.outbox_id = p_outbox_id;
    end if;
    return;
  end if;
  -- Unknown or already sent.
  raise exception 'Pending email not found' using errcode = 'P0002';
end $$;

revoke execute on function crdc.claim_status_emails(integer) from public, anon, authenticated;
revoke execute on function crdc.finish_status_email(bigint, text) from public, anon, authenticated;
grant execute on function crdc.claim_status_emails(integer) to service_role;
grant execute on function crdc.finish_status_email(bigint, text) to service_role;
