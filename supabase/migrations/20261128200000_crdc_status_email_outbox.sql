-- Status-change emails to researchers (prototype).
--
-- When an item reaches a status the researcher must act on or is waiting for, a row is added to
-- crdc.notification_outbox in the same transaction as the status change. The Edge Function
-- send-status-emails claims pending rows, sends them through the email provider and marks them sent.
-- A failed send is retried up to 5 times; nothing is lost if the provider is down.
-- An email still unsent 48 hours after the status change is skipped, never sent: if sending is
-- switched on later (or the provider is down for days), researchers do not get a burst of stale news.
--
-- The outbox stores no email address, name or note: the function reads the address at send time.
-- Only service_role can claim or finish rows. No anon or authenticated access.

create table crdc.notification_outbox (
  outbox_id  bigint generated always as identity primary key,
  history_id bigint not null unique references crdc.request_status_history on delete cascade,
  item_id    bigint not null references crdc.request_items,
  request_id bigint not null references crdc.service_requests,
  event      text not null check (event in ('PAYMENT_ORDER', 'REVISIONS', 'COMPLETED', 'DELIVERED')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at    timestamptz,
  skipped_at timestamptz,
  attempts   smallint not null default 0 check (attempts between 0 and 5),
  last_error text check (char_length(last_error) <= 500)
);
create index notification_outbox_pending on crdc.notification_outbox (outbox_id)
  where sent_at is null and skipped_at is null;

alter table crdc.notification_outbox enable row level security;
revoke all on crdc.notification_outbox from public, anon, authenticated;

-- Queue an email when the status history gets one of the four researcher-facing statuses.
create function crdc.queue_status_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_request bigint;
begin
  select s.code into v_code from crdc.request_statuses s where s.status_id = new.status_id;
  if coalesce(v_code, '') not in ('PAYMENT_ORDER', 'REVISIONS', 'COMPLETED', 'DELIVERED') then
    return new;
  end if;
  select i.request_id into v_request from crdc.request_items i where i.item_id = new.item_id;
  insert into crdc.notification_outbox (history_id, item_id, request_id, event)
  values (new.history_id, new.item_id, v_request, v_code)
  on conflict (history_id) do nothing;
  return new;
end $$;
revoke execute on function crdc.queue_status_email() from public, anon, authenticated;

create trigger queue_status_email after insert on crdc.request_status_history
  for each row execute function crdc.queue_status_email();

-- Claim up to p_limit pending emails. Rows claimed more than 10 minutes ago without being finished
-- are claimable again (the sender crashed). Each claim counts as an attempt. Rows older than
-- 48 hours are marked skipped first and never claimed.
create function crdc.claim_status_emails(p_limit integer default 20)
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

-- Mark a claimed email as sent (p_error null) or failed (p_error set; it can be claimed again).
create function crdc.finish_status_email(p_outbox_id bigint, p_error text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update crdc.notification_outbox o
  set sent_at    = case when p_error is null then now() end,
      last_error = left(p_error, 500),
      claimed_at = null
  where o.outbox_id = p_outbox_id and o.sent_at is null and o.skipped_at is null;
  if not found then
    raise exception 'Pending email not found' using errcode = 'P0002';
  end if;
end $$;

revoke execute on function crdc.claim_status_emails(integer) from public, anon, authenticated;
revoke execute on function crdc.finish_status_email(bigint, text) from public, anon, authenticated;
grant execute on function crdc.claim_status_emails(integer) to service_role;
grant execute on function crdc.finish_status_email(bigint, text) to service_role;
