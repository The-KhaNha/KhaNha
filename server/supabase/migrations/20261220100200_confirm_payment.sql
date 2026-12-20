-- confirm_payment (P5 PR 08, P5.2 and P5.3; docs/PAYMENTS.md "Confirming a payment"): the one function that turns a
-- paid checkout into an order the kitchen sees. The return from the payment page, the webhook and the reconciler all
-- reach it through confirmPaidOrder() (services/payment.service.ts), so a duplicate or late signal changes nothing.
-- Written once with every branch the phase needs, each switched by a parameter, instead of re-created by later PRs.

create type public.acceptance_mode as enum ('AUTO', 'LIMITED_ITEMS', 'ALL');

alter table public.orders
  add column paid_at timestamptz,
  -- Until when the store may accept an AWAITING_ACCEPTANCE order (P5.5).
  add column acceptance_deadline timestamptz,
  -- The promise made when the payment landed, and when it counts as broken (the promise plus the store's buffer).
  add column promised_ready_at timestamptz,
  add column sla_deadline timestamptz,
  -- The platform's share, as it was when the customer paid: a later change of rate never reaches a paid order.
  add column commission_bps integer check (commission_bps between 0 and 5000);

alter table public.site_settings
  add column default_commission_bps integer not null default 0 check (default_commission_bps between 0 and 5000);

alter table public.stores
  -- Set by the operator, never by the store (null: the site's default).
  add column commission_bps integer check (commission_bps between 0 and 5000),
  add column acceptance_mode public.acceptance_mode not null default 'LIMITED_ITEMS',
  add column acceptance_timeout_seconds integer not null default 300 check (acceptance_timeout_seconds between 60 and 900),
  add column sla_buffer_minutes integer not null default 10 check (sla_buffer_minutes between 0 and 60);

insert into public.feature_flags (key, description, enabled, client_visible)
values
  ('real_payments', 'With a real payment provider configured, only a flagged store can check out (P5).', false, false),
  ('acceptance_flow', 'Paid orders the store must accept wait in AWAITING_ACCEPTANCE (P5.5).', false, true),
  ('cancellation_by_customer', 'Customers cancel their own orders by the store''s policy (P5.8).', false, true);

-- Gives an order its pickup token as it becomes visible to the store, as place_order did (P6.2).
create function public.give_pickup_token(p_order_id uuid, p_store_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_business_date date;
  v_token text;
begin
  v_business_date := public.business_date(now(), (select timezone from public.stores where id = p_store_id));
  v_token := public.next_pickup_token(p_store_id, v_business_date);
  update public.orders set business_date = v_business_date, pickup_token = v_token where id = p_order_id;
  return v_token;
end;
$$;

revoke execute on function public.give_pickup_token(uuid, uuid) from public, anon, authenticated, service_role;

-- Confirms the order's payment, which the API has read from the payment's own provider (never from the browser).
-- Under the order's lock; returns the order's status afterwards:
--   1. a payment already PAID (or refunded since) returns the status and emits nothing;
--   2. an amount that is not the order's total raises PAYMENT_AMOUNT_MISMATCH and changes nothing;
--   3. an ABANDONED order takes its stock again, all lines or none; when any line cannot, the order is REJECTED, the
--      payment is still recorded as PAID, and all of it is refunded (LATE_PAYMENT);
--   4. otherwise the payment is PAID, the commission snapshotted, the promise made and the ledger posted;
--   5. the order is AWAITING_ACCEPTANCE when p_acceptance_enabled and the store's mode asks for it, else PLACED.
-- p_promised_minutes is the cart's ETA (P6.1); null falls back to the store's longest preparation time.
create function public.confirm_payment(
  p_order_id uuid,
  p_provider text,
  p_gateway_order_id text,
  p_amount_paise bigint,
  p_method text,
  p_paid_at timestamptz,
  p_acceptance_enabled boolean,
  p_promised_minutes integer default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_payment record;
  v_store record;
  v_line record;
  v_restocked boolean := true;
  v_next public.order_status;
  v_promise timestamptz;
  v_token text;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select id, status, order_number, total_paise, store_id into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  select id, state into v_payment
    from public.payments
   where order_id = p_order_id and provider = p_provider and gateway_order_id = p_gateway_order_id
     for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  -- 1. Confirmed once: the webhook, the return and the reconciler may all arrive.
  if v_payment.state in ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') then
    return v_order.status;
  end if;
  -- 2. Never place an order for money other than its total: a bug, or someone else's payment.
  if p_amount_paise is distinct from v_order.total_paise then
    raise exception using
      message = 'PAYMENT_AMOUNT_MISMATCH',
      detail = jsonb_build_object('orderId', p_order_id, 'paidPaise', p_amount_paise, 'totalPaise', v_order.total_paise)::text;
  end if;
  if v_order.status not in ('PENDING_PAYMENT', 'ABANDONED') then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  select commission_bps, acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes, prep_time_max_minutes
    into v_store from public.stores where id = v_order.store_id;

  -- 3. Paid after its hold was let go: the stock again, as create_checkout takes it (items locked in id order, a
  -- conditional decrement). The block is a savepoint, so a line that fails puts back the lines taken before it.
  if v_order.status = 'ABANDONED' then
    begin
      perform 1
        from public.menu_items
       where id in (select menu_item_id from public.order_items where order_id = p_order_id)
       order by id
         for no key update;
      for v_line in
        select oi.id, oi.menu_item_id, oi.quantity, m.stock_quantity
          from public.order_items oi
          join public.menu_items m on m.id = oi.menu_item_id
         where oi.order_id = p_order_id
         order by oi.menu_item_id, oi.line_number
      loop
        -- Untracked now: nothing to take, nothing to give back later.
        continue when v_line.stock_quantity is null;
        update public.menu_items
           set stock_quantity = stock_quantity - v_line.quantity
         where id = v_line.menu_item_id and stock_quantity >= v_line.quantity;
        if not found then
          raise exception using message = 'LATE_STOCK_GONE';
        end if;
        update public.order_items set reserved_quantity = v_line.quantity where id = v_line.id;
      end loop;
    exception
      when raise_exception then
        if sqlerrm <> 'LATE_STOCK_GONE' then
          raise;
        end if;
        v_restocked := false;
    end;
  end if;

  update public.payments
     set state = 'PAID', paid_at = coalesce(p_paid_at, now()), method = left(p_method, 40)
   where id = v_payment.id;
  perform public.post_journal(
    'PAYMENT_CONFIRMED', p_order_id,
    jsonb_build_array(
      jsonb_build_object('account', 'GATEWAY_CLEARING', 'direction', 'DEBIT', 'amountPaise', v_order.total_paise),
      jsonb_build_object('account', 'CUSTOMER_FUNDS', 'direction', 'CREDIT', 'amountPaise', v_order.total_paise)
    ),
    'PAYMENT_CONFIRMED:' || v_payment.id,
    p_gateway_order_id
  );
  perform public.emit_event(
    'payment.confirmed', 'payment', v_payment.id, v_order.store_id,
    jsonb_build_object('orderId', p_order_id, 'provider', p_provider), p_actor, p_request_id
  );

  if not v_restocked then
    update public.orders
       set status = 'REJECTED', payment_status = 'PAID', paid_at = coalesce(p_paid_at, now()), hold_expires_at = null
     where id = p_order_id;
    perform public.request_refund(p_order_id, v_order.total_paise, 'LATE_PAYMENT', p_actor, p_request_id);
    perform public.emit_event(
      'order.rejected', 'order', p_order_id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'REJECTED',
                         'reason', 'STOCK_UNAVAILABLE_AFTER_PAYMENT'),
      p_actor, p_request_id
    );
    return 'REJECTED';
  end if;

  -- 4 and 5. The promise starts when the money lands, bounded as place_order bounded it.
  v_promise := now() + make_interval(mins => case
    when p_promised_minutes between 1 and 600 then p_promised_minutes
    else v_store.prep_time_max_minutes
  end);
  v_next := case
    when p_acceptance_enabled and (
      v_store.acceptance_mode = 'ALL'
      or (v_store.acceptance_mode = 'LIMITED_ITEMS'
          and exists (select 1 from public.order_items where order_id = p_order_id and reserved_quantity > 0))
    ) then 'AWAITING_ACCEPTANCE'
    else 'PLACED'
  end;

  update public.orders
     set status = v_next,
         payment_status = 'PAID',
         paid_at = coalesce(p_paid_at, now()),
         hold_expires_at = null,
         commission_bps = coalesce(v_store.commission_bps, (select default_commission_bps from public.site_settings)),
         estimated_ready_at = v_promise,
         promised_ready_at = v_promise,
         sla_deadline = v_promise + make_interval(mins => v_store.sla_buffer_minutes),
         acceptance_deadline = case when v_next = 'AWAITING_ACCEPTANCE'
           then now() + make_interval(secs => v_store.acceptance_timeout_seconds) end
   where id = p_order_id;

  -- Last, after the stock locks: the counter row is the one lock every order at this store shares.
  v_token := public.give_pickup_token(p_order_id, v_order.store_id);
  perform public.emit_event(
    case when v_next = 'PLACED' then 'order.placed' else 'order.awaiting_acceptance' end,
    'order', p_order_id, v_order.store_id,
    -- The payload place_order's order.placed carried, so no consumer of it changes.
    jsonb_build_object('orderNumber', v_order.order_number, 'pickupToken', v_token),
    p_actor, p_request_id
  );
  return v_next;
end;
$$;

revoke execute on function
  public.confirm_payment(uuid, text, text, bigint, text, timestamptz, boolean, integer, jsonb, text)
  from public, anon, authenticated;
grant execute on function
  public.confirm_payment(uuid, text, text, bigint, text, timestamptz, boolean, integer, jsonb, text)
  to service_role;

-- The provider says the payment failed. The order stays PENDING_PAYMENT, so the customer may try again while the hold
-- lasts (a provider order can still be paid after a failed attempt). true when it changed now; a payment already paid
-- is never marked failed (a late or out-of-order signal), and a repeat changes nothing.
create function public.mark_payment_failed(
  p_order_id uuid,
  p_gateway_order_id text,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment record;
  v_store_id uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The order's lock first, as confirm_payment takes it.
  select store_id into v_store_id from public.orders where id = p_order_id for update;
  select id, state into v_payment
    from public.payments where order_id = p_order_id and gateway_order_id = p_gateway_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_payment.state not in ('CREATED', 'PENDING') then
    return false;
  end if;
  update public.payments set state = 'FAILED' where id = v_payment.id;
  perform public.emit_event(
    'payment.failed', 'payment', v_payment.id, v_store_id,
    jsonb_build_object('orderId', p_order_id), p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.mark_payment_failed(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.mark_payment_failed(uuid, text, jsonb, text) to service_role;
