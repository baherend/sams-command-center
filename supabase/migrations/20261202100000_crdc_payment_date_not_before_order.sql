-- A payment date cannot be earlier than the day the payment order was issued.
-- The procedural guides require the payment order first, then payment, then the receipt.
--
-- The order issue time is the PAYMENT_ORDER event recorded in request_status_history for the
-- items linked to the payment. The comparison uses the Cairo calendar date, because the
-- researcher enters the date printed on the receipt.
-- Applies when paid_at is set or changed. A payment without a PAYMENT_ORDER event
-- (legacy rows) has no lower bound.

create or replace function private.trg_payment_not_before_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_date date;
begin
  if new.paid_at is null or new.paid_at is not distinct from old.paid_at then
    return new;
  end if;

  select (min(h.changed_at) at time zone 'Africa/Cairo')::date
  into v_order_date
  from crdc.request_items i
  join crdc.request_status_history h on h.item_id = i.item_id
  join crdc.request_statuses s on s.status_id = h.status_id and s.code = 'PAYMENT_ORDER'
  where i.payment_id = new.payment_id;

  if v_order_date is not null and new.paid_at < v_order_date then
    raise exception 'Payment date cannot be earlier than the date the payment order was issued'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.trg_payment_not_before_order() from public, anon, authenticated;

drop trigger if exists payment_not_before_order on crdc.payments;
create trigger payment_not_before_order
  before update of paid_at on crdc.payments
  for each row execute function private.trg_payment_not_before_order();
