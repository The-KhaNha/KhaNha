-- Refunds (P5 PRs 07 and 11, P5.7; docs/PAYMENTS.md "Refunds"). A refund is asked for by a transition function, in its
-- own transaction (request_refund: the row, the ledger posting and refund.requested commit with the move that caused
-- it), and carried out by the worker (jobs/payments.ts) through the payment's own provider. Always to the original
-- payment, never a separate transfer, and only for an order whose payment is PAID.

-- Four states, not the roadmap's five: a failed attempt goes back to REQUESTED with its attempt counted.
create type public.refund_state as enum ('REQUESTED', 'PROCESSING', 'PROCESSED', 'MANUAL_REVIEW');
-- The roadmap's reasons without LINE_UNAVAILABLE (partial acceptance is deferred) and ADMIN_ADJUSTMENT (manual refunds
-- are P7.4).
create type public.refund_reason as enum (
  'REJECTED_BY_STORE',
  'ACCEPTANCE_TIMEOUT',
  'STOCK_UNAVAILABLE',
  'SLA_BREACH',
  'STORE_CANCELLED',
  'CUSTOMER_CANCELLED',
  'LATE_PAYMENT'
);

create table public.refunds (
  -- Our id is the provider's idempotency key for the refund: a retried create returns the first refund.
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  payment_id uuid not null references public.payments (id),
  amount_paise bigint not null check (amount_paise > 0),
  reason public.refund_reason not null,
  state public.refund_state not null default 'REQUESTED',
  gateway_refund_id text unique check (char_length(gateway_refund_id) between 1 and 200),
  attempts integer not null default 0 check (attempts >= 0),
  -- What the last failed attempt said: the provider's error, never a payload.
  last_error text check (char_length(last_error) <= 500),
  requested_by jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  processed_at timestamptz,
  check ((state = 'PROCESSED') = (processed_at is not null))
);
create index refunds_order_id_idx on public.refunds (order_id);
create index refunds_payment_id_idx on public.refunds (payment_id);
-- The reconciler's and the admin's open refunds.
create index refunds_open_idx on public.refunds (state) where state <> 'PROCESSED';

create trigger refunds_set_updated_at
  before update on public.refunds
  for each row execute function public.set_updated_at();

alter table public.refunds enable row level security;
revoke all on table public.refunds from public, anon, authenticated, service_role;
grant select on table public.refunds to service_role;

-- Asks for a refund of p_amount_paise of the order's payment: inserts it REQUESTED, moves the money from what the
-- platform holds for the customer to what it owes back (REFUND_REQUESTED: CUSTOMER_FUNDS → REFUNDS_PAYABLE) and emits
-- refund.requested, which the worker carries out. Called by the transition functions inside their own transaction,
-- never by a route. The payment's row lock serialises two requests for one order, so together they never exceed it.
-- Refusals (P0001): PAYMENT_NOT_PAID (no payment, or not paid), REFUND_EXCEEDS_PAYMENT (more than is left: the amount
-- less every refund already asked for, processed or not). Returns the refund's id.
create function public.request_refund(
  p_order_id uuid,
  p_amount_paise bigint,
  p_reason public.refund_reason,
  p_actor jsonb default null,
  p_request_id text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment record;
  v_store_id uuid;
  v_asked bigint;
  v_refund_id uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  if p_amount_paise is null or p_amount_paise <= 0 or p_reason is null then
    raise exception 'request_refund: a positive amount and a reason are required';
  end if;

  select id, amount_paise, state into v_payment from public.payments where order_id = p_order_id for update;
  if not found or v_payment.state not in ('PAID', 'PARTIALLY_REFUNDED') then
    raise exception using
      message = 'PAYMENT_NOT_PAID',
      detail = jsonb_build_object('orderId', p_order_id, 'state', v_payment.state)::text;
  end if;

  select coalesce(sum(amount_paise), 0) into v_asked from public.refunds where payment_id = v_payment.id;
  if v_asked + p_amount_paise > v_payment.amount_paise then
    raise exception using
      message = 'REFUND_EXCEEDS_PAYMENT',
      detail = jsonb_build_object('orderId', p_order_id, 'refundablePaise', v_payment.amount_paise - v_asked)::text;
  end if;

  insert into public.refunds (order_id, payment_id, amount_paise, reason, requested_by)
  values (p_order_id, v_payment.id, p_amount_paise, p_reason, p_actor)
  returning id into v_refund_id;

  perform public.post_journal(
    'REFUND_REQUESTED', p_order_id,
    jsonb_build_array(
      jsonb_build_object('account', 'CUSTOMER_FUNDS', 'direction', 'DEBIT', 'amountPaise', p_amount_paise),
      jsonb_build_object('account', 'REFUNDS_PAYABLE', 'direction', 'CREDIT', 'amountPaise', p_amount_paise)
    ),
    'REFUND_REQUESTED:' || v_refund_id
  );

  select store_id into v_store_id from public.orders where id = p_order_id;
  -- Ids only: an event never carries an amount.
  perform public.emit_event(
    'refund.requested', 'refund', v_refund_id, v_store_id,
    jsonb_build_object('orderId', p_order_id, 'reason', p_reason), p_actor, p_request_id
  );
  return v_refund_id;
end;
$$;

revoke execute on function public.request_refund(uuid, bigint, public.refund_reason, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.request_refund(uuid, bigint, public.refund_reason, jsonb, text) to service_role;

-- The worker starts an attempt: REQUESTED → PROCESSING, counted. Answers the state it is in afterwards: PROCESSING (go
-- ahead), PROCESSED (done already: a repeated job) or MANUAL_REVIEW (given up: nothing more to do). PROCESSING again
-- is a second attempt of one the worker lost (its message came back), also counted.
create function public.begin_refund_attempt(p_refund_id uuid)
returns public.refund_state
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state public.refund_state;
begin
  select state into v_state from public.refunds where id = p_refund_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_state in ('PROCESSED', 'MANUAL_REVIEW') then
    return v_state;
  end if;
  update public.refunds set state = 'PROCESSING', attempts = attempts + 1 where id = p_refund_id;
  return 'PROCESSING';
end;
$$;

-- The provider has paid the refund: PROCESSED, added to the payment's refunded amount (REFUNDED once all of it is back),
-- the ledger's REFUND_PROCESSED (REFUNDS_PAYABLE → GATEWAY_CLEARING) and refund.processed. true when it changed now;
-- a repeat (the job and a webhook both saw it) changes nothing and emits nothing. A refund given up as MANUAL_REVIEW
-- that the provider paid after all is marked processed too: the money left.
create function public.mark_refund_processed(p_refund_id uuid, p_gateway_refund_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_id uuid;
  v_refund record;
  v_payment record;
begin
  -- The payment first, then the refund: request_refund takes the payment's lock, so the two never wait in a circle.
  select payment_id into v_payment_id from public.refunds where id = p_refund_id;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  select id, amount_paise, refunded_paise into v_payment from public.payments where id = v_payment_id for update;
  select id, order_id, amount_paise, state into v_refund from public.refunds where id = p_refund_id for update;
  if v_refund.state = 'PROCESSED' then
    return false;
  end if;

  update public.refunds
     set state = 'PROCESSED', processed_at = now(), gateway_refund_id = p_gateway_refund_id, last_error = null
   where id = p_refund_id;
  update public.payments
     set refunded_paise = refunded_paise + v_refund.amount_paise,
         state = case when refunded_paise + v_refund.amount_paise = amount_paise then 'REFUNDED'
                      else 'PARTIALLY_REFUNDED' end::public.payment_state
   where id = v_payment.id;

  perform public.post_journal(
    'REFUND_PROCESSED', v_refund.order_id,
    jsonb_build_array(
      jsonb_build_object('account', 'REFUNDS_PAYABLE', 'direction', 'DEBIT', 'amountPaise', v_refund.amount_paise),
      jsonb_build_object('account', 'GATEWAY_CLEARING', 'direction', 'CREDIT', 'amountPaise', v_refund.amount_paise)
    ),
    'REFUND_PROCESSED:' || p_refund_id,
    p_gateway_refund_id
  );
  perform public.emit_event(
    'refund.processed', 'refund', p_refund_id, (select store_id from public.orders where id = v_refund.order_id),
    jsonb_build_object('orderId', v_refund.order_id), '{"type": "SYSTEM"}'::jsonb, null
  );
  return true;
end;
$$;

-- An attempt failed: back to REQUESTED for the next one, with what went wrong; with p_give_up (the last attempt) it is
-- MANUAL_REVIEW instead, and refund.manual_review tells an operator. The money stays in REFUNDS_PAYABLE either way.
-- A refund processed meanwhile (a webhook) is left as it is.
create function public.mark_refund_retry(p_refund_id uuid, p_error text, p_give_up boolean default false)
returns public.refund_state
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund record;
begin
  select order_id, state into v_refund from public.refunds where id = p_refund_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_refund.state in ('PROCESSED', 'MANUAL_REVIEW') then
    return v_refund.state;
  end if;
  update public.refunds
     set state = case when p_give_up then 'MANUAL_REVIEW' else 'REQUESTED' end::public.refund_state,
         last_error = left(p_error, 500)
   where id = p_refund_id;
  if p_give_up then
    perform public.emit_event(
      'refund.manual_review', 'refund', p_refund_id,
      (select store_id from public.orders where id = v_refund.order_id),
      jsonb_build_object('orderId', v_refund.order_id), '{"type": "SYSTEM"}'::jsonb, null
    );
    return 'MANUAL_REVIEW';
  end if;
  return 'REQUESTED';
end;
$$;

revoke execute on function
  public.begin_refund_attempt(uuid),
  public.mark_refund_processed(uuid, text),
  public.mark_refund_retry(uuid, text, boolean)
from public, anon, authenticated;
grant execute on function
  public.begin_refund_attempt(uuid),
  public.mark_refund_processed(uuid, text),
  public.mark_refund_retry(uuid, text, boolean)
to service_role;

-- A processed refund reaches the customer (P6.3): "₹200 refunded".
insert into public.event_subscriptions (event_type, queue_name) values ('refund.processed', 'q_notifications');
