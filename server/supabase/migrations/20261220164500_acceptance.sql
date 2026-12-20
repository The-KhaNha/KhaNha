-- Acceptance (P5 PR 14, P5.5; docs/PAYMENTS.md "Acceptance"): a paid order confirm_payment left in AWAITING_ACCEPTANCE
-- is accepted by the store (PLACED), rejected by it with a reason, or rejected for it when its deadline passes. A
-- rejection gives the stock back and refunds the whole payment in the same transaction.

alter table public.orders
  -- Why the order ended where it did: a rejection's reason today (OUT_OF_STOCK, TOO_BUSY, CLOSING, OTHER,
  -- ACCEPTANCE_TIMEOUT), the store's cancel reasons later. The note is the store's own words, at most 200 characters.
  add column status_reason text check (status_reason ~ '^[A-Z_]{1,40}$'),
  add column status_note text check (char_length(status_note) <= 200);

-- expire_acceptance's scan, the shape of orders_hold_expires_at_idx.
create index orders_acceptance_deadline_idx on public.orders (acceptance_deadline)
  where status = 'AWAITING_ACCEPTANCE';

-- What the order reserved goes back on the shelf, as a cancel gives it (update_order_status): items locked in id order,
-- the order every stock writer takes them in; only what this order took; an item untracked now is left alone. Nothing
-- stays reserved afterwards, as abandon_checkout leaves it, so a second call returns nothing. The caller holds the
-- order's lock.
create function public.return_order_stock(p_order_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform 1
    from public.menu_items
   where id in (select menu_item_id from public.order_items where order_id = p_order_id and reserved_quantity > 0)
     and stock_quantity is not null
   order by id
     for no key update;
  update public.menu_items m
     set stock_quantity = m.stock_quantity + returned.quantity
    from (
      select menu_item_id, sum(reserved_quantity)::integer as quantity
      from public.order_items
      where order_id = p_order_id and reserved_quantity > 0
      group by menu_item_id
    ) as returned
   where m.id = returned.menu_item_id
     and m.stock_quantity is not null;
  update public.order_items set reserved_quantity = 0 where order_id = p_order_id and reserved_quantity > 0;
end;
$$;

revoke execute on function public.return_order_stock(uuid) from public, anon, authenticated, service_role;

-- The store accepts: AWAITING_ACCEPTANCE → PLACED, emitting order.accepted (not order.placed: the store's "new order"
-- notification already went out on order.awaiting_acceptance). true when it moved now; false for a repeat (the order
-- is already PLACED). An accept that loses the race to the deadline's rejection finds REJECTED and is refused.
create function public.accept_order(p_order_id uuid, p_actor jsonb default null, p_request_id text default null)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_order record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select status, order_number, store_id into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.status = 'PLACED' then
    return false;
  end if;
  if v_order.status <> 'AWAITING_ACCEPTANCE' then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  update public.orders set status = 'PLACED' where id = p_order_id;
  perform public.emit_event(
    'order.accepted', 'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'PLACED'),
    p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.accept_order(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.accept_order(uuid, jsonb, text) to service_role;

-- The store rejects (OUT_OF_STOCK, TOO_BUSY, CLOSING, OTHER), or the deadline does (ACCEPTANCE_TIMEOUT):
-- AWAITING_ACCEPTANCE → REJECTED, the stock back, and the whole payment refunded (REJECTED_BY_STORE or
-- ACCEPTANCE_TIMEOUT), emitting order.rejected. true when it moved now; false for a repeat (already REJECTED).
create function public.reject_order(
  p_order_id uuid,
  p_reason text,
  p_note text default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
-- Definer: return_order_stock and request_refund (refunds is SELECT-only for service_role) are not the API's to call.
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_payment record;
  v_left bigint;
begin
  if p_reason is null or p_reason not in ('OUT_OF_STOCK', 'TOO_BUSY', 'CLOSING', 'OTHER', 'ACCEPTANCE_TIMEOUT') then
    raise exception 'reject_order: % is not a rejection reason', p_reason;
  end if;
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The order, then its items, then its payment, as cancel_order takes them.
  select status, order_number, store_id into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.status = 'REJECTED' then
    return false;
  end if;
  if v_order.status <> 'AWAITING_ACCEPTANCE' then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  perform public.return_order_stock(p_order_id);
  update public.orders
     set status = 'REJECTED', status_reason = p_reason, status_note = nullif(btrim(p_note), '')
   where id = p_order_id;

  select id, amount_paise into v_payment
    from public.payments
   where order_id = p_order_id and state in ('PAID', 'PARTIALLY_REFUNDED')
     for update;
  if found then
    select v_payment.amount_paise - coalesce(sum(amount_paise), 0) into v_left
      from public.refunds where payment_id = v_payment.id;
    if v_left > 0 then
      perform public.request_refund(
        p_order_id, v_left,
        case when p_reason = 'ACCEPTANCE_TIMEOUT' then 'ACCEPTANCE_TIMEOUT' else 'REJECTED_BY_STORE' end::public.refund_reason,
        p_actor, p_request_id
      );
    end if;
  end if;

  perform public.emit_event(
    'order.rejected', 'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'REJECTED',
                       'reason', p_reason),
    p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.reject_order(uuid, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.reject_order(uuid, text, text, jsonb, text) to service_role;

-- Rejects up to p_limit orders the store did not answer by their deadline, oldest first; returns how many. An order
-- another transaction holds (the store accepting it now) is skipped: the accept wins, or the next run takes it.
create function public.expire_acceptance(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_orders uuid[];
  v_order_id uuid;
  v_count integer := 0;
begin
  select coalesce(array_agg(id order by acceptance_deadline), '{}')
    into v_orders
    from (
      select id, acceptance_deadline
        from public.orders
       where status = 'AWAITING_ACCEPTANCE' and acceptance_deadline <= p_now
       order by acceptance_deadline
       limit p_limit
         for update skip locked
    ) as due;

  -- Every item the batch returns, locked in id order before the first rejection (expire_holds explains the deadlock
  -- this prevents).
  perform 1
    from public.menu_items
   where id in (
           select menu_item_id from public.order_items where order_id = any (v_orders) and reserved_quantity > 0
         )
   order by id
     for no key update;

  foreach v_order_id in array v_orders
  loop
    if public.reject_order(v_order_id, 'ACCEPTANCE_TIMEOUT', null, '{"type": "SCHEDULER"}'::jsonb, null) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.expire_acceptance(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.expire_acceptance(timestamptz, integer) to service_role;

-- A job of its own, not a line in run_order_deadlines (as complaint escalation is): in one transaction, a failure here
-- would undo the minute's expired holds, and two batches of item locks, each in id order but one after the other, could
-- deadlock with a cancel or a checkout holding one item of each.
select cron.schedule('acceptance-deadlines', '* * * * *', $$select public.expire_acceptance(now())$$);
