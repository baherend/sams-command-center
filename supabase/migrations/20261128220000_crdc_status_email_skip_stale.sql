-- Skip status emails that were not sent within 48 hours of the status change.
--
-- 20261128200000 queues an email for every researcher-facing status change. If that migration is
-- deployed before the sender function is switched on, or the email provider is down for days, the
-- queue would later go out as a burst of stale news. From now on, rows older than 48 hours are
-- marked skipped (with a reason) and never claimed.
--
-- A row is only skipped when it is unclaimed or its claim is older than 10 minutes, so a normal send
-- is never skipped mid-flight. If a send does run past 10 minutes and the row is skipped meanwhile,
-- finish_status_email does not fail: a success is still recorded as sent (the provider did accept the
-- email), and a failure leaves the row skipped.

alter table crdc.notification_outbox add column if not exists skipped_at timestamptz;

drop index if exists crdc.notification_outbox_pending;
create index notification_outbox_pending on crdc.notification_outbox (outbox_id)
  where sent_at is null and skipped_at is null;

create or replace function crdc.claim_status_emails(p_limit integer default 20)
returns table (outbox_id bigint, event text, request_id bigint, recipient text,
               service_ar text, service_en text, attempts smallint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  update crdc.notification_outbox o
  set skipped_at = now(), claimed_at = null,
      last_error = 'Skipped: not sent within 48 hours of the status change'
  where o.sent_at is null and o.skipped_at is null
    and o.created_at < now() - interval '48 hours'
    and (o.claimed_at is null or o.claimed_at < now() - interval '10 minutes');
  return query
  with picked as (
    select o.outbox_id from crdc.notification_outbox o
    where o.sent_at is null and o.skipped_at is null and o.attempts < 5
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
  -- Skipped while it was being sent: no error. Record a success truthfully; ignore a failure.
  if exists (select 1 from crdc.notification_outbox o
             where o.outbox_id = p_outbox_id and o.sent_at is null and o.skipped_at is not null) then
    if p_error is null then
      update crdc.notification_outbox o set sent_at = now(), claimed_at = null
      where o.outbox_id = p_outbox_id;
    end if;
    return;
  end if;
  raise exception 'Pending email not found' using errcode = 'P0002';
end $$;


revoke execute on function crdc.claim_status_emails(integer) from public, anon, authenticated;
revoke execute on function crdc.finish_status_email(bigint, text) from public, anon, authenticated;
grant execute on function crdc.claim_status_emails(integer) to service_role;
grant execute on function crdc.finish_status_email(bigint, text) to service_role;
