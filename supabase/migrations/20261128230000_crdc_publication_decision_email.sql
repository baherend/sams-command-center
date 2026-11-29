-- Email the researcher when the editorial decision on their paper becomes accepted or rejected.
--
-- Publication decisions live in crdc.publication_submissions, not in request_status_history, so the
-- status-change trigger never sees them. This adds a second source to the same outbox and sender:
-- a row comes either from a status-history row (history_id) or from a publication decision
-- (submission_id), never both. Claiming, retries, the 48-hour skip and the privacy rules are shared.
--
-- Behaviour, by design:
-- * 'pending' and 'revisions' send nothing here; a revisions request already reaches the researcher
--   through the REVISIONS item status.
-- * Decision emails wait 10 minutes before they can be sent. A later decision supersedes an unsent
--   earlier one (it is marked skipped), so accepted -> rejected within that window sends only the
--   rejection. Once an email has gone out, a later different decision is announced as well.
-- * One email per submission and outcome. If the decision moves away and back (accepted -> revisions
--   -> accepted) before anything was sent, the pending email stands; if the earlier email was
--   skipped (stale or superseded) and never sent, it is queued again; if it was sent, nothing new.
-- * Rows are removed with their submission (on delete cascade). Submissions are not deletable by
--   application roles, so this only follows a manual clean-up of synthetic data.
-- * A queueing failure is reported as a warning and never blocks the editorial decision.

alter table crdc.notification_outbox
  alter column history_id drop not null,
  add column if not exists submission_id bigint references crdc.publication_submissions on delete cascade,
  drop constraint if exists notification_outbox_event_check,
  add constraint notification_outbox_event_check
    check (event in ('PAYMENT_ORDER', 'REVISIONS', 'COMPLETED', 'DELIVERED', 'PUB_ACCEPTED', 'PUB_REJECTED')),
  drop constraint if exists notification_outbox_one_source,
  add constraint notification_outbox_one_source
    check ((history_id is null) <> (submission_id is null)),
  drop constraint if exists notification_outbox_submission_event,
  add constraint notification_outbox_submission_event unique (submission_id, event);

create or replace function crdc.queue_publication_decision_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_request bigint;
  v_event text;
begin
  if new.decision is distinct from 'accepted' and new.decision is distinct from 'rejected' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.decision is not distinct from new.decision then
    return new;
  end if;
  v_event := case new.decision when 'accepted' then 'PUB_ACCEPTED' when 'rejected' then 'PUB_REJECTED' end;
  begin
    select i.request_id into v_request from crdc.request_items i where i.item_id = new.item_id;
    -- A later decision supersedes an unsent earlier one.
    update crdc.notification_outbox o
    set skipped_at = now(), claimed_at = null,
        last_error = left('Superseded by a later decision: ' || coalesce(o.last_error, ''), 500)
    where o.submission_id = new.submission_id and o.event <> v_event
      and o.sent_at is null and o.skipped_at is null;
    -- Queue it, or queue again an earlier email for the same outcome that was skipped and never sent.
    insert into crdc.notification_outbox (submission_id, item_id, request_id, event)
    values (new.submission_id, new.item_id, v_request, v_event)
    on conflict (submission_id, event) do update
      set created_at = now(), skipped_at = null, claimed_at = null, attempts = 0, last_error = null
      where crdc.notification_outbox.sent_at is null and crdc.notification_outbox.skipped_at is not null;
  exception when others then
    raise warning 'publication decision email not queued for submission %: %', new.submission_id, sqlerrm;
  end;
  return new;
end $$;
revoke execute on function crdc.queue_publication_decision_email() from public, anon, authenticated;

drop trigger if exists queue_publication_decision_email on crdc.publication_submissions;
create trigger queue_publication_decision_email
  after insert or update of decision on crdc.publication_submissions
  for each row execute function crdc.queue_publication_decision_email();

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

revoke execute on function crdc.claim_status_emails(integer) from public, anon, authenticated;
grant execute on function crdc.claim_status_emails(integer) to service_role;
