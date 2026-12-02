-- Payments (P5 PR 06, P5.3; docs/PAYMENTS.md "Checkout"). One payment per order: the provider's order for it, made by
-- the API outside any transaction (POST /api/checkout) and then attached here. Its state moves when the provider says
-- so (confirm_payment, PR 08; the webhook inbox, PR 10). Written only through attach_payment and the functions after it.

create type public.payment_state as enum
  ('CREATED', 'PENDING', 'PAID', 'FAILED', 'EXPIRED', 'PARTIALLY_REFUNDED', 'REFUNDED');

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id),
  provider text not null check (char_length(provider) between 1 and 40),
  gateway_order_id text not null unique check (char_length(gateway_order_id) between 1 and 200),
  amount_paise bigint not null check (amount_paise > 0),
  state public.payment_state not null default 'CREATED',
  -- 'upi', 'card', ... for analytics; no card or VPA data is ever stored.
  method text check (char_length(method) <= 40),
  paid_at timestamptz,
  refunded_paise bigint not null default 0 check (refunded_paise >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (refunded_paise <= amount_paise)
);

create trigger payments_set_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

alter table public.payments enable row level security;
revoke all on table public.payments from public, anon, authenticated, service_role;
grant select on table public.payments to service_role;

-- Attaches the provider's order to a checkout. Under the order's lock, so it and abandon_checkout never interleave: a
-- checkout let go cannot get a payment, and an order with a payment is never let go to make way for a retry. A repeat
-- with the same provider order returns the payment it attached (a replayed checkout). Returns the payment's id.
create function public.attach_payment(
  p_order_id uuid,
  p_provider text,
  p_gateway_order_id text,
  p_amount_paise bigint,
  p_actor jsonb default null,
  p_request_id text default null
)
-- Security definer: the API's role may only read payments.
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_payment record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select status, order_number, total_paise, store_id, hold_expires_at into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  select id, provider, gateway_order_id into v_payment from public.payments where order_id = p_order_id;
  if found then
    if v_payment.provider = p_provider and v_payment.gateway_order_id = p_gateway_order_id then
      -- A replay that outlived the hold gets no session either; an order past PENDING_PAYMENT (paid) is answered as before.
      if v_order.status = 'PENDING_PAYMENT' and v_order.hold_expires_at <= clock_timestamp() then
        raise exception using
          message = 'CHECKOUT_EXPIRED',
          detail = jsonb_build_object('orderId', p_order_id, 'orderNumber', v_order.order_number)::text;
      end if;
      return v_payment.id;
    end if;
    -- The provider's create is idempotent on our order id, so a second provider order is a bug, not a customer's doing.
    raise exception 'attach_payment: order % already has another payment', p_order_id;
  end if;

  -- The hold ran out (or the checkout was let go) while the provider was being asked: nothing to pay for any more. Run
  -- out counts before the sweep has abandoned it (it runs every minute), or the sweep would abandon a paid-for order.
  if v_order.status <> 'PENDING_PAYMENT' or v_order.hold_expires_at <= clock_timestamp() then
    raise exception using
      message = 'CHECKOUT_EXPIRED',
      detail = jsonb_build_object('orderId', p_order_id, 'orderNumber', v_order.order_number)::text;
  end if;
  if p_amount_paise is distinct from v_order.total_paise then
    raise exception 'attach_payment: % paise is not the order''s total', p_amount_paise;
  end if;

  insert into public.payments (order_id, provider, gateway_order_id, amount_paise)
  values (p_order_id, p_provider, p_gateway_order_id, p_amount_paise)
  returning id into v_payment;

  -- Ids only: an event never carries an amount.
  perform public.emit_event(
    'payment.created', 'payment', v_payment.id, v_order.store_id,
    jsonb_build_object('orderId', p_order_id, 'provider', p_provider), p_actor, p_request_id
  );
  return v_payment.id;
end;
$$;

revoke execute on function public.attach_payment(uuid, text, text, bigint, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.attach_payment(uuid, text, text, bigint, jsonb, text) to service_role;

-- From the body in 20261201094709_checkout_holds.sql; new: with p_release_key, an order with a payment attached is
-- left as it is (false). The release is the API giving up after its own provider call failed; another request with the
-- same key may have attached a payment meanwhile, and that order stays payable through its session.
create or replace function public.abandon_checkout(
  p_order_id uuid,
  p_reason text,
  p_actor jsonb default null,
  p_request_id text default null,
  p_release_key boolean default false
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_order record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The reasons an unpaid checkout ends: its hold ran out, the customer let it go, or the payment failed for good.
  if p_reason is null or p_reason not in ('HOLD_EXPIRED', 'CUSTOMER_CANCELLED', 'PAYMENT_FAILED') then
    raise exception 'abandon_checkout: unknown reason %', p_reason;
  end if;

  -- The order's lock serialises this against a payment confirming it (PR 08) and against a second abandon.
  select status, order_number, store_id into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.status = 'ABANDONED' then
    return false;
  end if;
  if v_order.status <> 'PENDING_PAYMENT' then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;
  if p_release_key and exists (select 1 from public.payments where order_id = p_order_id) then
    return false;
  end if;

  -- The stock back, as a cancel gives it (update_order_status): items locked in id order, the order create_checkout
  -- takes them in; only what this order took; an item untracked now is left alone; in full, even past the stock cap.
  perform 1
    from public.menu_items
   where id in (select menu_item_id from public.order_items where order_id = p_order_id and reserved_quantity > 0)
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
  -- Nothing is held any more, so nothing can be given back twice.
  update public.order_items set reserved_quantity = 0 where order_id = p_order_id and reserved_quantity > 0;

  update public.orders
     set status = 'ABANDONED',
         idempotency_key = case when p_release_key then null else idempotency_key end
   where id = p_order_id;

  perform public.emit_event(
    'order.abandoned', 'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'ABANDONED', 'reason', p_reason),
    p_actor, p_request_id
  );
  return true;
end;
$$;

-- From the body in 20261130091824_ledger.sql; new: payments are wiped with the orders they belong to (truncate refuses
-- a table another one references unless both go in one statement).
create or replace function public.reset_demo_orders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.database_environment) then
    raise exception using message = 'DEMO_RESET_REFUSED',
      hint = 'This database is not marked local or staging (public.database_environment), so it is treated as production.';
  end if;
  -- The only way past the ledger's truncate guards: as their owner, inside this one transaction.
  alter table public.ledger_entries disable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions disable trigger ledger_transactions_no_truncate;
  truncate public.ledger_entries, public.ledger_transactions, public.ledger_accounts,
    public.payments, public.order_item_modifiers, public.order_items, public.orders restart identity;
  insert into public.ledger_accounts (type)
  select t from unnest(enum_range(null::public.ledger_account_type)) as t where t <> 'VENDOR_PAYABLE';
  alter table public.ledger_entries enable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions enable trigger ledger_transactions_no_truncate;
end;
$$;
