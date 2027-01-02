-- Payments off (flag pay_at_counter, docs/PAYMENTS.md "Paying at the counter"): an order checked out a moment ago is placed
-- with no payment, as orders were before online payment, and paid at the counter. The API reads the flag only outside
-- production. No payments row and no journal entry: cancel_order, reject_order and post_order_settled already treat an
-- order with no paid payment as having nothing to refund or settle.

create function public.place_counter_order(
  p_order_id uuid,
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
  v_store record;
  v_run_id uuid;
  v_run_skipped boolean := false;
  v_next public.order_status;
  v_promise timestamptz;
  v_business_date date;
  v_token text;
  -- The pre-order's run has had its reminder sweep.
  v_reminded boolean := false;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- confirm_payment's lock order: a pre-order's run before the order.
  select window_run_id into v_run_id from public.orders where id = p_order_id;
  if v_run_id is not null then
    select skipped into v_run_skipped from public.order_window_runs where id = v_run_id for update;
  end if;

  select id, status, order_number, store_id, window_run_id, pickup_from, pickup_until into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  -- Only a checkout still waiting, never one a provider took (its payment decides it), nor one whose run was skipped
  -- meanwhile: those stay as they are, and an unplaced hold runs out and gives its stock back.
  if v_order.status <> 'PENDING_PAYMENT' or v_run_skipped
     or exists (select 1 from public.payments where order_id = p_order_id) then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  select commission_bps, acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes, prep_time_max_minutes, timezone
    into v_store from public.stores where id = v_order.store_id for share;

  -- From here as confirm_payment places a paid order, without the payment.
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
         hold_expires_at = null,
         commission_bps = coalesce(v_store.commission_bps, (select default_commission_bps from public.site_settings)),
         estimated_ready_at = v_promise,
         promised_ready_at = v_promise,
         sla_deadline = coalesce(v_order.pickup_until, v_promise + make_interval(mins => v_store.sla_buffer_minutes)),
         acceptance_deadline = case when v_next = 'AWAITING_ACCEPTANCE'
           then now() + make_interval(secs => v_store.acceptance_timeout_seconds) end
   where id = p_order_id;

  if v_order.window_run_id is not null then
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
    jsonb_build_object('orderNumber', v_order.order_number, 'pickupToken', v_token, 'payAtCounter', true),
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

revoke execute on function public.place_counter_order(uuid, boolean, integer, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.place_counter_order(uuid, boolean, integer, jsonb, text) to service_role;

insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'pay_at_counter',
  'Orders skip online payment and are paid at the counter. Staging and local only: production ignores it.',
  false,
  false
);
