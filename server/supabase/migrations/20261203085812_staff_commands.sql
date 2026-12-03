-- Staff commands (P6.4): a customer's phone is read one order at a time, on a member's tap, and every read is audited.
-- The board's lists stop needing it (P6 PR 5 removes it from them); the number reaches a member only through this
-- function, which writes the audit row and answers the number in one transaction, so no read goes unrecorded.

-- The order must be `p_store_id`'s (the route's store, which admitted the caller) and one the board lists: any
-- other, or one still waiting for payment or abandoned, is NOT_FOUND, like a missing one. An order without a phone
-- answers null and records nothing: nothing was revealed.
create function public.reveal_customer_phone(
  p_order_id uuid,
  p_store_id uuid,
  p_actor jsonb,
  p_request_id text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
begin
  select customer_phone into v_phone
    from public.orders
   where id = p_order_id
     and store_id = p_store_id
     and status not in ('PENDING_PAYMENT', 'ABANDONED');
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_phone is null then
    return null;
  end if;

  insert into public.audit_log (
    actor_type, actor_id, actor_role, store_id, action, entity_type, entity_id, changes, request_id
  )
  values (
    coalesce(p_actor ->> 'type', 'SYSTEM')::public.actor_type,
    (p_actor ->> 'id')::uuid,
    coalesce(p_actor ->> 'storeRole', p_actor ->> 'role'),
    p_store_id,
    'order.phone_revealed',
    'order',
    p_order_id::text,
    null,
    p_request_id
  );
  return v_phone;
end;
$$;

revoke execute on function public.reveal_customer_phone(uuid, uuid, jsonb, text)
from public, anon, authenticated;
grant execute on function public.reveal_customer_phone(uuid, uuid, jsonb, text) to service_role;
