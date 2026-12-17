-- The customer cancels their own order (P7-B PR 05b): an order placed through POST /orders now keeps the cancellation
-- terms it was placed under, as a checkout already does, so a later change to the café's policy or the site's free
-- minutes never reaches it. An order without terms (placed before this) cannot be cancelled by its customer.
drop function public.place_order(
  uuid, uuid, text, public.payment_status, jsonb, text, text, uuid, jsonb, text, boolean, integer
);

-- place_order, from its last body (20261202150451_pickup.sql); new: p_policy_snapshot, the policy the API read for
-- this store (services/policy.service.ts). Null from an API that does not send it.
create function public.place_order(
  p_user_id uuid,
  p_store_id uuid,
  p_customer_name text,
  p_payment_status public.payment_status,
  p_lines jsonb,
  p_customer_phone text default null,
  p_note text default null,
  p_idempotency_key uuid default null,
  p_actor jsonb default null,
  p_request_id text default null,
  p_modifiers_enabled boolean default false,
  p_promised_minutes integer default null,
  p_policy_snapshot jsonb default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_order_number integer;
  v_business_date date;
  v_token text;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- A replay returns the order as it is, placed once. The same lock create_checkout takes (it is re-entrant), held
  -- from here, so a second request with the key waits until this one has placed the order, not only checked it out.
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_idempotency_key::text, 0));
    select id into v_order_id
      from public.orders
     where user_id = p_user_id and idempotency_key = p_idempotency_key;
    if found then
      return v_order_id;
    end if;
  end if;

  v_order_id := public.create_checkout(
    p_user_id, p_store_id, p_customer_name, p_lines,
    (select hold_ttl_seconds from public.site_settings), null, null,
    p_customer_phone, p_note, p_idempotency_key, p_actor, p_request_id, p_modifiers_enabled
  );

  -- Last, after the stock locks create_checkout took in id order: the counter row is the one lock every placement at
  -- this store shares, held for the shortest time.
  v_business_date := public.business_date(now(), (select timezone from public.stores where id = p_store_id));
  v_token := public.next_pickup_token(p_store_id, v_business_date);

  update public.orders
     set status = 'PLACED', payment_status = p_payment_status, hold_expires_at = null,
         business_date = v_business_date, pickup_token = v_token, policy_snapshot = p_policy_snapshot,
         estimated_ready_at = case
           when p_promised_minutes between 1 and 600 then now() + make_interval(mins => p_promised_minutes)
           else estimated_ready_at
         end
   where id = v_order_id
  returning order_number into v_order_number;

  perform public.emit_event(
    'order.placed', 'order', v_order_id, p_store_id,
    jsonb_build_object('orderNumber', v_order_number, 'pickupToken', v_token),
    p_actor, p_request_id
  );
  return v_order_id;
end;
$$;

revoke execute on function public.place_order(
  uuid, uuid, text, public.payment_status, jsonb, text, text, uuid, jsonb, text, boolean, integer, jsonb
) from public, anon, authenticated;
grant execute on function public.place_order(
  uuid, uuid, text, public.payment_status, jsonb, text, text, uuid, jsonb, text, boolean, integer, jsonb
) to service_role;
