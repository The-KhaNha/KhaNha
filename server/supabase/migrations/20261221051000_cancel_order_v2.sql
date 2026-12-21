-- Cancelling (P5 PR 16, P5.8 and P5.7; docs/PAYMENTS.md "Cancelling"): the rest of cancel_order beyond the refund that
-- 20261220100500_cancel_refunds.sql brought in. The customer cancels by the terms they paid under, the store by a reason;
-- the refund share is applied here, to the order's total, and a fee kept is posted to the ledger. The API ships calling
-- this signature; the old one stays for the API deployed before it, and goes with a later migration.

-- Cancels the order and, in the same transaction, refunds its share and posts any fee kept. true when it was cancelled
-- now; a repeat (already CANCELLED) changes nothing and returns false. Under the order's lock:
--   * p_expected_status (always passed; null means no expectation, as the store sends) is the status the customer saw: a
--     move since (the café started it) is refused with INVALID_STATUS_TRANSITION rather than refunded by the wrong
--     stage's terms;
--   * the customer cancels from AWAITING_ACCEPTANCE, PLACED or PREPARING, the store from PLACED or PREPARING;
--   * the store's cancel, and any cancel before the store accepted, refunds 100% whatever p_refund_percent says;
--   * the stock goes back only before PREPARING: once cooking started, the food is used;
--   * the refund is p_refund_percent of the total, never more than what is left of the payment; the rest of the
--     payment is the fee: the store keeps it less the order's commission, the platform the commission on it. An order
--     with no PAID payment (placed before payments) moves status and stock only.
create function public.cancel_order(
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

  -- The order, then its items, then its payment, as reject_order takes them.
  select status, order_number, store_id, total_paise, commission_bps into v_order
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

  v_percent := case when p_by = 'STORE' or v_order.status = 'AWAITING_ACCEPTANCE' then 100 else p_refund_percent end;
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
        case when p_by = 'STORE' then 'STORE_CANCELLED' else 'CUSTOMER_CANCELLED' end::public.refund_reason,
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

revoke execute on function
  public.cancel_order(uuid, public.order_status, text, integer, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function
  public.cancel_order(uuid, public.order_status, text, integer, text, text, jsonb, text)
  to service_role;
