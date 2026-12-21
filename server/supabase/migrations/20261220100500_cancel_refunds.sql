-- A cancel refunds what was paid (P5 plan PR 16's core, brought into PR A). Every order is paid online from
-- 20261220100400_drop_place_order.sql, so a cancel that refunded nothing would keep the customer's money, and the
-- customer's own cancel (P7-B PR 05b) refused every paid order. Cancellation fees are 0 (20261216150641), so an allowed
-- cancel always refunds everything still refundable: the payment less every refund already asked for.

-- Cancels the order as update_order_status does (its sources, its stock back, its event) and, in the same transaction,
-- asks for the refund of what is left of its payment (request_refund; none for an order with no paid payment, placed
-- before P5). true when it was cancelled now; a repeat changes nothing, refunds nothing and emits nothing.
create function public.cancel_order(
  p_order_id uuid,
  p_from_statuses public.order_status[],
  p_reason public.refund_reason,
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
  v_left bigint;
begin
  if p_reason is null or p_reason not in ('STORE_CANCELLED', 'CUSTOMER_CANCELLED') then
    raise exception 'cancel_order: % is not a cancellation reason', p_reason;
  end if;
  -- The order first (update_order_status locks it), then its payment, the order confirm_payment takes them in.
  if not public.update_order_status(p_order_id, 'CANCELLED', p_from_statuses, p_actor, p_request_id) then
    return false;
  end if;
  select id, amount_paise into v_payment
    from public.payments
   where order_id = p_order_id and state in ('PAID', 'PARTIALLY_REFUNDED')
     for update;
  if found then
    select v_payment.amount_paise - coalesce(sum(amount_paise), 0) into v_left
      from public.refunds where payment_id = v_payment.id;
    if v_left > 0 then
      perform public.request_refund(p_order_id, v_left, p_reason, p_actor, p_request_id);
    end if;
  end if;
  return true;
end;
$$;

revoke execute on function public.cancel_order(uuid, public.order_status[], public.refund_reason, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.cancel_order(uuid, public.order_status[], public.refund_reason, jsonb, text)
  to service_role;
