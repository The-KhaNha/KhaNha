-- Cancelling a pre-order, and turning pre-orders on (P7-B PR 14b, P7-B.5; docs/PAYMENTS.md "Pre-orders"):
--   * a customer cancels a pre-order free until its run's cutoff, or until the pickup a move gave it (cancel_until),
--     and not after, whatever the store's policy (cancel_order);
--   * a café skipping a run that has orders cancels each as the store, 100%, and may not once one is ready; moving one
--     moves its orders' times (and a pickup day's token) with it, opens cancelling until the new pickup and tells each
--     customer (order.pickup_moved) (change_order_window_run);
--   * a payment that lands on a skipped run is refunded (confirm_payment);
--   * a moved run is swept again at its new times, with or without orders (order_window_runs_rearm);
--   * order_windows goes on.

alter table public.order_window_runs add column cancel_until timestamptz;

create or replace function public.cancel_order(
  p_order_id uuid,
  p_expected_status public.order_status,
  p_by text,
  p_refund_percent integer,
  p_reason text default null,
  p_note text default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
-- Definer: return_order_stock, request_refund and post_journal are not the API's to call.
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_payment record;
  v_percent integer;
  v_left bigint;
  v_refund bigint;
  v_fee bigint;
  v_commission bigint;
  v_lines jsonb;
  v_run_id uuid;
  v_run record;
begin
  if p_by is null or p_by not in ('CUSTOMER', 'STORE') then
    raise exception 'cancel_order: % is not who cancels', p_by;
  end if;
  if p_refund_percent is null or p_refund_percent not between 0 and 100 then
    raise exception 'cancel_order: % is not a refund percentage', p_refund_percent;
  end if;
  if p_by = 'STORE' and (p_reason is null or p_reason not in ('OUT_OF_STOCK', 'TOO_BUSY', 'CLOSING', 'OTHER')) then
    raise exception 'cancel_order: % is not a store''s reason', p_reason;
  end if;
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- A pre-order's run first, then the order, as create_checkout and confirm_payment take them: skipping a run locks it
  -- and then cancels its orders, so a cancel holding the order while it waits for the run would deadlock with it. The
  -- share lock also orders this cancel against the close sweep (which locks the run for update): one or the other.
  select window_run_id into v_run_id from public.orders where id = p_order_id;
  if v_run_id is not null then
    select cutoff_at, cancel_until into v_run from public.order_window_runs where id = v_run_id for share;
  end if;

  -- The order, then its items, then its payment, as reject_order takes them.
  select status, order_number, store_id, total_paise, commission_bps, sla_breached_at into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.status = 'CANCELLED' then
    return false;
  end if;
  if (p_expected_status is not null and v_order.status <> p_expected_status)
     or not (v_order.status = any (case p_by
       when 'CUSTOMER' then array['AWAITING_ACCEPTANCE', 'PLACED', 'PREPARING']::public.order_status[]
       else array['PLACED', 'PREPARING']::public.order_status[] end)) then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  -- A pre-order's rule (P7-B.5), whatever the store's policy: free until the run's cutoff, or until the pickup it was
  -- moved to (cancel_until), on the database clock; refused after, unless the café broke its promise (below). The API
  -- judged the same, but this is what binds. clock_timestamp(), not now(): a cancel that waited on the run's lock while
  -- the close sweep counted it began before the cutoff, and its transaction's time would still let it through.
  -- Nested: v_run is unassigned for an ordinary order, and naming its fields in one condition fails whatever comes first.
  if p_by = 'CUSTOMER' and v_run_id is not null and v_order.sla_breached_at is null then
    if clock_timestamp() >= greatest(v_run.cutoff_at, coalesce(v_run.cancel_until, v_run.cutoff_at)) then
      raise exception using
        message = 'NOT_CANCELLABLE',
        detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
    end if;
  end if;

  -- The café's fault: its own cancel, one before it accepted, or one after it broke its promise (sla_breached_at); and
  -- a pre-order, which is cancelled only while it is free.
  v_percent := case
    when p_by = 'STORE' or v_order.status = 'AWAITING_ACCEPTANCE' or v_order.sla_breached_at is not null
         or v_run_id is not null then 100
    else p_refund_percent
  end;
  if v_order.status in ('AWAITING_ACCEPTANCE', 'PLACED') then
    perform public.return_order_stock(p_order_id);
  end if;
  update public.orders
     set status = 'CANCELLED',
         status_reason = case when p_by = 'STORE' then p_reason else 'CUSTOMER_CANCELLED' end,
         status_note = case when p_by = 'STORE' then nullif(btrim(p_note), '') end
   where id = p_order_id;

  select id, amount_paise into v_payment
    from public.payments
   where order_id = p_order_id and state in ('PAID', 'PARTIALLY_REFUNDED')
     for update;
  if found then
    select v_payment.amount_paise - coalesce(sum(amount_paise), 0) into v_left
      from public.refunds where payment_id = v_payment.id;
    v_refund := least(v_left, round(v_order.total_paise * v_percent / 100.0)::bigint);
    if v_refund > 0 then
      perform public.request_refund(
        p_order_id, v_refund,
        case
          when p_by = 'STORE' then 'STORE_CANCELLED'
          when v_order.sla_breached_at is not null then 'SLA_BREACH'
          else 'CUSTOMER_CANCELLED'
        end::public.refund_reason,
        p_actor, p_request_id
      );
    end if;
    v_fee := v_left - v_refund;
    if v_fee > 0 then
      v_commission := round(v_fee * coalesce(v_order.commission_bps, 0) / 10000.0)::bigint;
      v_lines := jsonb_build_array(
        jsonb_build_object('account', 'CUSTOMER_FUNDS', 'direction', 'DEBIT', 'amountPaise', v_fee)
      );
      if v_fee - v_commission > 0 then
        v_lines := v_lines || jsonb_build_object(
          'account', 'VENDOR_PAYABLE', 'storeId', v_order.store_id, 'direction', 'CREDIT',
          'amountPaise', v_fee - v_commission
        );
      end if;
      if v_commission > 0 then
        v_lines := v_lines || jsonb_build_object(
          'account', 'PLATFORM_REVENUE', 'direction', 'CREDIT', 'amountPaise', v_commission
        );
      end if;
      perform public.post_journal('CANCELLATION_FEE', p_order_id, v_lines, 'CANCELLATION_FEE:' || p_order_id);
    end if;
  end if;

  perform public.emit_event(
    'order.cancelled', 'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'CANCELLED',
                       'by', p_by, 'reason', case when p_by = 'STORE' then p_reason else 'CUSTOMER_CANCELLED' end),
    p_actor, p_request_id
  );
  return true;
end;
$$;


create or replace function public.confirm_payment(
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
  v_run record;
  v_restocked boolean := true;
  -- The pre-order lost its place in its run (closed, skipped or full) while it was not paid for.
  v_place_gone boolean := false;
  v_next public.order_status;
  v_promise timestamptz;
  v_business_date date;
  v_token text;
  -- The pre-order's run has had its reminder sweep.
  v_reminded boolean := false;
  v_run_id uuid;
  v_run_skipped boolean;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- A pre-order's run before the order (cancel_order's order): skipping or moving a run locks it, then its orders. For
  -- update, so the later reads of the run in this transaction never need to raise a share lock (two would deadlock).
  select window_run_id into v_run_id from public.orders where id = p_order_id;
  if v_run_id is not null then
    select skipped into v_run_skipped from public.order_window_runs where id = v_run_id for update;
  end if;

  select id, status, order_number, total_paise, store_id, window_run_id, pickup_from, pickup_until into v_order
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

  if v_payment.state in ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') then
    return v_order.status;
  end if;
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

  select commission_bps, acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes, prep_time_max_minutes, timezone
    into v_store from public.stores where id = v_order.store_id;

  if v_order.status = 'ABANDONED' and v_order.window_run_id is not null then
    -- Its place in the run was given up with its hold: it may take one again only while the run still takes orders.
    -- The run's lock, as a checkout for it takes it, so the count is not read by both at once.
    select r.skipped, r.cutoff_at, w.max_orders, w.deleted_at into v_run
      from public.order_window_runs r
      join public.order_windows w on w.id = r.window_id
     where r.id = v_order.window_run_id
       for update of r;
    -- clock_timestamp(): a payment that waited on the run's lock while the close sweep counted it began before the
    -- cutoff (cancel_order's reason).
    if v_run.skipped or v_run.deleted_at is not null or clock_timestamp() >= v_run.cutoff_at
       or (v_run.max_orders is not null and (
         select count(*) from public.orders
          where window_run_id = v_order.window_run_id and id <> p_order_id
            and status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
       ) >= v_run.max_orders)
       -- Each item's max_qty too: others may have taken its last portions while this one held none.
       or exists (
         select 1
           from public.order_items mine
           join public.order_window_runs r on r.id = v_order.window_run_id
           join public.order_window_items i on i.window_id = r.window_id and i.menu_item_id = mine.menu_item_id
          where mine.order_id = p_order_id and i.max_qty is not null
          group by mine.menu_item_id, i.max_qty
         having sum(mine.quantity) + coalesce((
           select sum(oi.quantity)
             from public.order_items oi
             join public.orders o on o.id = oi.order_id
            where o.window_run_id = v_order.window_run_id and o.id <> p_order_id
              and oi.menu_item_id = mine.menu_item_id
              and o.status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
         ), 0) > i.max_qty
       ) then
      v_place_gone := true;
    end if;
  end if;

  -- Skipped while it was being paid: its orders were cancelled and refunded, and this one joins them. It still holds
  -- its stock (an abandoned one gave it back with its hold).
  if v_order.status = 'PENDING_PAYMENT' and v_order.window_run_id is not null and v_run_skipped then
    v_place_gone := true;
    perform public.return_order_stock(p_order_id);
  end if;

  if v_order.status = 'ABANDONED' and not v_place_gone then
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

  if v_place_gone or not v_restocked then
    update public.orders
       set status = 'REJECTED', payment_status = 'PAID', paid_at = coalesce(p_paid_at, now()), hold_expires_at = null
     where id = p_order_id;
    perform public.request_refund(p_order_id, v_order.total_paise, 'LATE_PAYMENT', p_actor, p_request_id);
    perform public.emit_event(
      'order.rejected', 'order', p_order_id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'REJECTED',
                         'reason', case when v_place_gone then 'ORDER_WINDOW_CLOSED_AFTER_PAYMENT'
                           else 'STOCK_UNAVAILABLE_AFTER_PAYMENT' end),
      p_actor, p_request_id
    );
    return 'REJECTED';
  end if;

  if v_order.window_run_id is not null then
    v_promise := v_order.pickup_from;
    v_next := 'PLACED';
  else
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
  end if;

  update public.orders
     set status = v_next,
         payment_status = 'PAID',
         paid_at = coalesce(p_paid_at, now()),
         hold_expires_at = null,
         commission_bps = coalesce(v_store.commission_bps, (select default_commission_bps from public.site_settings)),
         estimated_ready_at = v_promise,
         promised_ready_at = v_promise,
         sla_deadline = coalesce(v_order.pickup_until, v_promise + make_interval(mins => v_store.sla_buffer_minutes)),
         acceptance_deadline = case when v_next = 'AWAITING_ACCEPTANCE'
           then now() + make_interval(secs => v_store.acceptance_timeout_seconds) end
   where id = p_order_id;

  -- Last, after the stock locks: the counter row is the one lock every order at this store shares. A pre-order's token
  -- is the pickup day's, so it is called out with that day's orders, not the day it was paid.
  if v_order.window_run_id is not null then
    -- `for share` waits for a reminder sweep under way (it locks the run for update), or makes the sweep skip the run
    -- until this order is visible to it: one of the two reminds it. Before the counter row, so nobody waits holding it.
    select reminded_at is not null and not skipped into v_reminded
      from public.order_window_runs where id = v_order.window_run_id for share;
    v_business_date := public.business_date(v_order.pickup_from, v_store.timezone);
    v_token := public.next_pickup_token(v_order.store_id, v_business_date);
    update public.orders set business_date = v_business_date, pickup_token = v_token where id = p_order_id;
  else
    v_token := public.give_pickup_token(p_order_id, v_order.store_id);
  end if;
  perform public.emit_event(
    case when v_next = 'PLACED' then 'order.placed' else 'order.awaiting_acceptance' end,
    'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'pickupToken', v_token),
    p_actor, p_request_id
  );
  if v_reminded and v_order.pickup_until > now() then
    perform public.emit_event(
      'order.pickup_soon', 'order', p_order_id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'status', v_next, 'windowRunId', v_order.window_run_id),
      p_actor, p_request_id
    );
  end if;
  return v_next;
end;
$$;


create or replace function public.change_order_window_run(
  p_store_id uuid,
  p_window_id uuid,
  p_run_id uuid,
  p_change jsonb,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_run public.order_window_runs;
  v_tz text;
  v_day date;
  v_new public.order_window_runs;
  v_order record;
  v_moved boolean;
  v_window_minutes integer;
  v_new_day date;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- No key update, not update: it still waits for (and stops) the sweeps, a payment and a cancel, which lock the run
  -- for update or share, but not an order's foreign-key check (for key share). Staff marking one of its orders ready
  -- hold that order and then take that check; for update here, while this waits for their order, deadlocked.
  select r.* into v_run
    from public.order_window_runs r
    join public.order_windows w on w.id = r.window_id and w.deleted_at is null
   where r.id = p_run_id and r.window_id = p_window_id and r.store_id = p_store_id
     for no key update of r;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_run.pickup_until <= p_now then
    raise exception using message = 'INVALID_STATUS_TRANSITION';
  end if;

  v_new := v_run;
  if p_change ? 'skipped' then
    v_new.skipped := (p_change ->> 'skipped')::boolean;
  else
    select timezone into v_tz from public.stores where id = p_store_id;
    v_day := (p_change ->> 'pickupOn')::date;
    v_new.pickup_on := v_day;
    -- Left out, the opening stays as stored (an opens-now one-off's to the second), so an unchanged save is no change.
    if p_change ? 'opensAt' then
      v_new.opens_at := public.order_window_instant(v_day, (p_change ->> 'opensDaysBefore')::integer,
                                                    (p_change ->> 'opensAt')::time, v_tz);
    end if;
    v_new.cutoff_at := public.order_window_instant(v_day, (p_change ->> 'cutoffDaysBefore')::integer,
                                                   (p_change ->> 'cutoffAt')::time, v_tz);
    v_new.pickup_from := public.order_window_instant(v_day, 0, (p_change ->> 'pickupFrom')::time, v_tz);
    v_new.pickup_until := public.order_window_instant(v_day, 0, (p_change ->> 'pickupUntil')::time, v_tz);
    if not (v_new.opens_at < v_new.cutoff_at and v_new.cutoff_at <= v_new.pickup_from
            and v_new.pickup_from < v_new.pickup_until and v_new.pickup_until > p_now) then
      raise exception using message = 'VALIDATION_ERROR';
    end if;
    if v_day <> v_run.pickup_on and exists (
      select 1 from public.order_window_runs where window_id = p_window_id and pickup_on = v_day
    ) then
      raise exception using message = 'ORDER_WINDOW_RUN_EXISTS';
    end if;
  end if;

  if (v_new.pickup_on, v_new.opens_at, v_new.cutoff_at, v_new.pickup_from, v_new.pickup_until, v_new.skipped)
     = (v_run.pickup_on, v_run.opens_at, v_run.cutoff_at, v_run.pickup_from, v_run.pickup_until, v_run.skipped) then
    return false;
  end if;

  -- Skipping a run that has orders cancels each as the store, 100% (P7-B PR 14b). Not once one is ready: the café
  -- made it, and hands it over (the user, 24 December 2026).
  if v_new.skipped and not v_run.skipped then
    -- Its live orders first, then the stock they hold, each in id order: the run's lock does not stop staff marking one
    -- ready meanwhile (this waits for it, and the check below sees it), and the cancels below then take no stock lock
    -- out of order against another transaction's (return_order_stock locks the same rows, already held here).
    perform 1 from public.orders
     where window_run_id = p_run_id and status in ('PLACED', 'PREPARING', 'READY')
     order by id
       for update;
    perform 1 from public.menu_items
     where id in (select i.menu_item_id
                    from public.order_items i
                    join public.orders o on o.id = i.order_id
                   where o.window_run_id = p_run_id and o.status in ('PLACED', 'PREPARING') and i.reserved_quantity > 0)
       and stock_quantity is not null
     order by id
       for no key update;
    if exists (select 1 from public.orders where window_run_id = p_run_id and status = 'READY') then
      raise exception using message = 'ORDER_WINDOW_RUN_READY';
    end if;
  end if;

  -- Moving a run that has paid orders: each customer may cancel free until the new pickup starts, even after the
  -- cutoff (they never agreed to the new time; the user, 24 December 2026).
  v_moved := (v_new.cutoff_at, v_new.pickup_from, v_new.pickup_until)
             is distinct from (v_run.cutoff_at, v_run.pickup_from, v_run.pickup_until);
  -- A checkout still paying counts: it pays for the moved time it never saw.
  if v_moved and exists (
    select 1 from public.orders
     where window_run_id = p_run_id and status in ('PENDING_PAYMENT', 'PLACED', 'PREPARING', 'READY')
  ) then
    v_new.cancel_until := v_new.pickup_from;
  end if;

  update public.order_window_runs
     set pickup_on = v_new.pickup_on, opens_at = v_new.opens_at, cutoff_at = v_new.cutoff_at,
         pickup_from = v_new.pickup_from, pickup_until = v_new.pickup_until, skipped = v_new.skipped,
         cancel_until = v_new.cancel_until, changed_at = p_now
   where id = p_run_id;

  if v_new.skipped and not v_run.skipped then
    for v_order in
      select id from public.orders where window_run_id = p_run_id and status in ('PLACED', 'PREPARING') order by id
    loop
      perform public.cancel_order(v_order.id, null, 'STORE', 100, 'OTHER',
                                  'The café cancelled this pre-order pickup.', p_actor, p_request_id);
    end loop;
  end if;

  if v_moved then
    -- Every order that may still be paid or collected keeps the times it copied at checkout: they follow the run, with
    -- the promise, the SLA deadline (detect_sla_breaches) and a ready order's pickup deadline (expire_pickup_windows).
    -- shortcut: the run's lock is taken before these orders' while confirm_payment takes the run first too, so no
    -- deadlock; a cancel by the store holds the order alone and only waits here.
    select pickup_window_minutes, timezone into v_window_minutes, v_tz from public.stores where id = p_store_id;
    v_new_day := public.business_date(v_new.pickup_from, v_tz);
    for v_order in
      select id, status, order_number, business_date from public.orders
       where window_run_id = p_run_id and status not in ('COLLECTED', 'CANCELLED', 'REJECTED', 'EXPIRED')
       order by id
         for update
    loop
      update public.orders
         set pickup_from = v_new.pickup_from,
             pickup_until = v_new.pickup_until,
             estimated_ready_at = case when status in ('PLACED', 'PREPARING', 'READY') then v_new.pickup_from
                                       else estimated_ready_at end,
             promised_ready_at = case when status in ('PLACED', 'PREPARING', 'READY') then v_new.pickup_from
                                      else promised_ready_at end,
             sla_deadline = case when status in ('PLACED', 'PREPARING', 'READY') then v_new.pickup_until
                                 else sla_deadline end,
             pickup_deadline = case when status = 'READY'
               then greatest(now() + make_interval(mins => v_window_minutes), v_new.pickup_until)
               else pickup_deadline end
       where id = v_order.id;
      if v_order.status in ('PLACED', 'PREPARING', 'READY') then
        -- A token is the pickup day's (confirm_payment): a run moved to another day calls it out with that day's.
        if v_order.business_date is distinct from v_new_day then
          update public.orders
             set business_date = v_new_day, pickup_token = public.next_pickup_token(p_store_id, v_new_day)
           where id = v_order.id;
        end if;
        perform public.emit_event(
          'order.pickup_moved', 'order', v_order.id, p_store_id,
          jsonb_build_object('orderNumber', v_order.order_number, 'pickupFrom', v_new.pickup_from,
                             'cancelUntil', v_new.cancel_until),
          p_actor, p_request_id
        );
      end if;
    end loop;
  end if;

  perform public.emit_event(
    case when v_new.skipped and not v_run.skipped then 'order_window.run_skipped' else 'order_window.run_changed' end,
    'order_window_run', p_run_id, p_store_id, jsonb_build_object('windowId', p_window_id), p_actor, p_request_id
  );
  return true;
end;
$$;


-- A moved run is closed and reminded again at its new times: the store's count and the customers' reminder follow the
-- pickup. Its orders' times moved with it (change_order_window_run), so a second reminder names the new time.
create or replace function public.rearm_order_window_run()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.closed_at := null;
  new.reminded_at := null;
  return new;
end;
$$;

revoke execute on function public.rearm_order_window_run() from public, anon, authenticated;

-- Created again here: it is the trigger that calls the function above, so this migration stands on its own.
drop trigger if exists order_window_runs_rearm on public.order_window_runs;
create trigger order_window_runs_rearm
  before update of cutoff_at, pickup_from, pickup_until on public.order_window_runs
  for each row
  when ((old.cutoff_at, old.pickup_from, old.pickup_until)
        is distinct from (new.cutoff_at, new.pickup_from, new.pickup_until))
  execute function public.rearm_order_window_run();

insert into public.event_subscriptions (event_type, queue_name) values ('order.pickup_moved', 'q_notifications');

-- The close sweep's notice names the close it reports (closedAt): a run moved after closing reopens and closes again,
-- and the worker must tell the first close's notice (its count out of date) from the current one. The body is
-- 20261225080100_order_window_batch.sql's but for that field; create or replace keeps its grants.
create or replace function public.close_order_window_runs(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_run record;
  v_orders integer;
  v_count integer := 0;
begin
  perform set_config('app.actor', '{"type": "SCHEDULER"}', true);
  perform set_config('app.request_id', '', true);
  for v_run in
    select r.id, r.store_id, r.window_id, r.skipped, r.pickup_from, w.name
      from public.order_window_runs r
      join public.order_windows w on w.id = r.window_id
     where r.closed_at is null and r.cutoff_at <= p_now
       -- A checkout started before the cutoff may still be paying (its hold outlives the cutoff): wait for it, so the
       -- store's count includes it. Even past its hold, until expire_holds abandons it: confirm_payment still takes a
       -- PENDING_PAYMENT order as it stands, and only an ABANDONED one is refused after the cutoff.
       and not exists (
         select 1 from public.orders o
          where o.window_run_id = r.id and o.status = 'PENDING_PAYMENT'
       )
     order by r.cutoff_at
     limit p_limit
       for update of r skip locked
  loop
    -- Again, now the run is locked: the scan's snapshot predates the lock, and a checkout that committed meanwhile is
    -- still paying. The next sweep closes the run once it is settled.
    continue when exists (
      select 1 from public.orders o
       where o.window_run_id = v_run.id and o.status = 'PENDING_PAYMENT'
    );
    update public.order_window_runs set closed_at = p_now where id = v_run.id;
    select count(*) into v_orders
      from public.orders
     where window_run_id = v_run.id and status in ('PLACED', 'PREPARING', 'READY');
    if not v_run.skipped and v_orders > 0 then
      perform public.emit_event(
        'order_window.closed', 'order_window_run', v_run.id, v_run.store_id,
        jsonb_build_object('windowId', v_run.window_id, 'name', v_run.name, 'orders', v_orders,
                           'pickupFrom', v_run.pickup_from, 'closedAt', p_now),
        '{"type": "SCHEDULER"}'::jsonb, null
      );
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;


update public.feature_flags set enabled = true where key = 'order_windows';
