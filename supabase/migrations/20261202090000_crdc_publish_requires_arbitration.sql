-- Publishing (PUB_PUBLISH) must not start before arbitration (PUB_ARBITRATION) is completed
-- when both are in the same request. Publishing requested alone is unaffected.
--
-- Rule (agreed): while the arbitration item of the same request is not COMPLETED or DELIVERED,
-- the publishing item cannot move to IN_PROGRESS, REVISIONS, COMPLETED or DELIVERED.
-- Both items may still reach PAID together (single payment).
--
-- Enforced on request_status_history, which every status change goes through
-- (staff status function and receipt approval alike).

create or replace function private.trg_publish_requires_arbitration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_id bigint;
  v_option     text;
  v_new_code   text;
  v_arb_code   text;
begin
  select s.code into v_new_code from crdc.request_statuses s where s.status_id = new.status_id;
  if v_new_code is null or v_new_code not in ('IN_PROGRESS','REVISIONS','COMPLETED','DELIVERED') then
    return new;
  end if;

  select i.request_id, f.option_code
  into v_request_id, v_option
  from crdc.request_items i
  join crdc.fee_schedule f on f.fee_id = i.fee_id
  where i.item_id = new.item_id;

  if v_option is distinct from 'PUB_PUBLISH' then
    return new;
  end if;

  -- Lock the sibling so a concurrent arbitration change is validated against committed state.
  select s.code into v_arb_code
  from crdc.request_items a
  join crdc.fee_schedule fa on fa.fee_id = a.fee_id and fa.option_code = 'PUB_ARBITRATION'
  join crdc.request_statuses s on s.status_id = a.status_id
  where a.request_id = v_request_id
  limit 1
  for share of a;

  -- No arbitration item in this request: publishing was requested alone.
  if v_arb_code is null then
    return new;
  end if;

  if v_arb_code not in ('COMPLETED','DELIVERED') then
    raise exception 'Publishing cannot proceed until arbitration is completed'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.trg_publish_requires_arbitration() from public, anon, authenticated;

drop trigger if exists publish_requires_arbitration on crdc.request_status_history;
create trigger publish_requires_arbitration
  before insert on crdc.request_status_history
  for each row execute function private.trg_publish_requires_arbitration();
