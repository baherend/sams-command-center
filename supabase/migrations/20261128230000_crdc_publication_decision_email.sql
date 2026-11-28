-- Email the researcher when the editorial decision on their paper becomes accepted or rejected.
--
-- Publication decisions live in crdc.publication_submissions, not in request_status_history, so the
-- status-change trigger never sees them. This adds a second source to the same outbox and sender:
-- a row now comes either from a status-history row (history_id) or from a publication decision
-- (submission_id). Claiming, retries, the 48-hour skip and the privacy rules are unchanged.
--
-- One email per submission and outcome: if a decision moves away and back (accepted -> revisions ->
-- accepted), the researcher is not told twice. 'pending' and 'revisions' send nothing here; a
-- revisions request already reaches the researcher through the REVISIONS item status.

alter table crdc.notification_outbox
  alter column history_id drop not null,
  add column submission_id bigint references crdc.publication_submissions on delete cascade,
  drop constraint notification_outbox_event_check,
  add constraint notification_outbox_event_check
    check (event in ('PAYMENT_ORDER', 'REVISIONS', 'COMPLETED', 'DELIVERED', 'PUB_ACCEPTED', 'PUB_REJECTED')),
  add constraint notification_outbox_one_source
    check ((history_id is null) <> (submission_id is null)),
  add constraint notification_outbox_submission_event unique (submission_id, event);

create function crdc.queue_publication_decision_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_request bigint;
begin
  if new.decision not in ('accepted', 'rejected') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.decision is not distinct from new.decision then
    return new;
  end if;
  select i.request_id into v_request from crdc.request_items i where i.item_id = new.item_id;
  insert into crdc.notification_outbox (submission_id, item_id, request_id, event)
  values (new.submission_id, new.item_id, v_request,
          case new.decision when 'accepted' then 'PUB_ACCEPTED' else 'PUB_REJECTED' end)
  on conflict (submission_id, event) do nothing;
  return new;
end $$;
revoke execute on function crdc.queue_publication_decision_email() from public, anon, authenticated;

create trigger queue_publication_decision_email
  after insert or update of decision on crdc.publication_submissions
  for each row execute function crdc.queue_publication_decision_email();
