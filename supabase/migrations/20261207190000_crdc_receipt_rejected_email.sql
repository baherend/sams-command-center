-- Email the researcher when the treasury rejects their payment receipt.
--
-- Without it a researcher whose receipt was rejected sees nothing until they open the portal, and
-- the service does not start: work begins only after the receipt is verified. Decision recorded
-- 2026-12-07 (team): this is the seventh status email, ahead of a "request received" email.
--
-- A third source for the same outbox and sender: a row comes from a status-history row
-- (history_id), a publication decision (submission_id) or a receipt rejection (payment_id), exactly
-- one of them. Claiming, retries, the 48-hour skip and the privacy rules are shared.
--
-- * One email per rejection. A receipt rejected, uploaded again and rejected again sends two.
-- * The rejection reason is NOT in the email (it stays behind sign-in, as in the audit-log rules);
--   the email asks the researcher to read it on the request page.
-- * A payment can cover several items of one request; the email names every service it covers.
-- * A queueing failure is reported as a warning and never blocks the cashier's decision.

alter table crdc.notification_outbox
  add column if not exists payment_id bigint references crdc.payments on delete cascade,
  drop constraint if exists notification_outbox_event_check,
  add constraint notification_outbox_event_check
    check (event in ('PAYMENT_ORDER', 'REVISIONS', 'COMPLETED', 'DELIVERED',
                     'PUB_ACCEPTED', 'PUB_REJECTED', 'RECEIPT_REJECTED')),
  drop constraint if exists notification_outbox_one_source,
  add constraint notification_outbox_one_source
    check (num_nonnulls(history_id, submission_id, payment_id) = 1),
  drop constraint if exists notification_outbox_payment_event,
  add constraint notification_outbox_payment_event
    check ((payment_id is not null) = (event = 'RECEIPT_REJECTED'));

create or replace function crdc.queue_receipt_rejected_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_item bigint;
begin
  if new.receipt_status is distinct from 'rejected' or old.receipt_status is not distinct from 'rejected' then
    return new;
  end if;
  begin
    select min(i.item_id) into v_item from crdc.request_items i where i.payment_id = new.payment_id;
    if v_item is null then
      return new;  -- a payment order with no linked item has nobody to tell about
    end if;
    insert into crdc.notification_outbox (payment_id, item_id, request_id, event)
    values (new.payment_id, v_item, new.request_id, 'RECEIPT_REJECTED');
  exception when others then
    raise warning 'receipt rejection email not queued for payment %: %', new.payment_id, sqlerrm;
  end;
  return new;
end $$;
revoke execute on function crdc.queue_receipt_rejected_email() from public, anon, authenticated;

drop trigger if exists queue_receipt_rejected_email on crdc.payments;
create trigger queue_receipt_rejected_email
  after update of receipt_status on crdc.payments
  for each row execute function crdc.queue_receipt_rejected_email();

-- Same as 20261128230000, except that a receipt email names every service its payment covers.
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
      -- Publication decisions wait 10 minutes, so a decision corrected right away is not announced.
      and (o.event not in ('PUB_ACCEPTED', 'PUB_REJECTED') or o.created_at <= now() - interval '10 minutes')
    order by o.outbox_id
    limit p_limit
    for update skip locked
  ), claimed as (
    update crdc.notification_outbox o
    set claimed_at = now(), attempts = o.attempts + 1
    from picked where o.outbox_id = picked.outbox_id
    returning o.outbox_id, o.event, o.request_id, o.item_id, o.payment_id, o.attempts
  )
  select c.outbox_id, c.event, c.request_id, r.email,
         coalesce(pay.names_ar, s.name_ar),
         case when pay.names_ar is null then s.name_en else pay.names_en end,
         c.attempts
  from claimed c
  join crdc.request_items i on i.item_id = c.item_id
  join crdc.services s on s.service_id = i.service_id
  join crdc.service_requests sr on sr.request_id = c.request_id
  join crdc.researchers r on r.researcher_id = sr.researcher_id
  left join lateral (
    select string_agg(distinct s2.name_ar, '، ') as names_ar,
           string_agg(distinct coalesce(s2.name_en, s2.name_ar), ', ') as names_en
    from crdc.request_items i2
    join crdc.services s2 on s2.service_id = i2.service_id
    where c.payment_id is not null and i2.payment_id = c.payment_id
  ) pay on true
  order by c.outbox_id;
end $$;

revoke execute on function crdc.claim_status_emails(integer) from public, anon, authenticated;
grant execute on function crdc.claim_status_emails(integer) to service_role;
