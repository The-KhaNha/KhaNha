-- The webhook inbox (P5 PR 10, P5.4; docs/PAYMENTS.md "Webhooks"). POST /api/webhooks/:provider checks the signature,
-- then record_payment_event keeps the event (once: a provider's retry is ignored by the unique key) and emits
-- payment.webhook_received in the same transaction; the worker's q_payments consumer acts on it. A provider retries a
-- delivery we refused, and the reconciler (P5 PR 20) covers one that never arrives.

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (char_length(provider) between 1 and 40),
  provider_event_id text not null check (char_length(provider_event_id) between 1 and 200),
  kind text not null check (kind in ('payment', 'refund')),
  gateway_order_id text not null check (char_length(gateway_order_id) between 1 and 200),
  -- The verified event, ids and states only: the adapter strips everything personal before it reaches here.
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  -- What the handler did with it: CONFIRMED, FAILED, PENDING, REFUND_PROCESSED, UNKNOWN_ORDER, IGNORED.
  outcome text check (outcome ~ '^[A-Z][A-Z_]{1,39}$'),
  unique (provider, provider_event_id)
);
create index payment_events_received_at_idx on public.payment_events (received_at);

alter table public.payment_events enable row level security;
revoke all on table public.payment_events from public, anon, authenticated, service_role;
grant select, update on table public.payment_events to service_role;

-- Keeps one verified event and queues it; false for one already kept (a provider's retry), which queues nothing.
create function public.record_payment_event(
  p_provider text,
  p_provider_event_id text,
  p_kind text,
  p_gateway_order_id text,
  p_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.payment_events (provider, provider_event_id, kind, gateway_order_id, payload)
  values (p_provider, p_provider_event_id, p_kind, p_gateway_order_id, p_payload)
  on conflict (provider, provider_event_id) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  perform public.emit_event(
    'payment.webhook_received', 'payment_event', v_id, null,
    jsonb_build_object('provider', p_provider, 'kind', p_kind), '{"type": "SYSTEM"}'::jsonb, null
  );
  return true;
end;
$$;

revoke execute on function public.record_payment_event(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_payment_event(text, text, text, text, jsonb) to service_role;

-- The payments consumer: webhooks to act on, and refunds to carry out (jobs/payments.ts).
select pgmq.create('q_payments');
insert into public.event_subscriptions (event_type, queue_name)
values ('payment.webhook_received', 'q_payments'), ('refund.requested', 'q_payments');

-- Kept 30 days, like domain_events (ADR-011): long enough for any dispute about what a provider said.
create function public.purge_payment_events(p_now timestamptz default now(), p_keep interval default '30 days')
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from public.payment_events where received_at < p_now - p_keep returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke execute on function public.purge_payment_events(timestamptz, interval) from public, anon, authenticated;
grant execute on function public.purge_payment_events(timestamptz, interval) to service_role;

-- 21:32 UTC is 03:02 IST, between purge-session-activity and purge-fake-gateway-orders.
select cron.schedule('purge-payment-events', '32 21 * * *', $$select public.purge_payment_events()$$);

-- From the body in 20261217115654_complaints.sql; new: refunds go with the payments they belong to. The inbox is not an
-- order's table and stays.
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
  truncate public.ledger_entries, public.ledger_transactions, public.ledger_accounts, public.complaints,
    public.refunds, public.payments, public.order_item_modifiers, public.order_items, public.orders restart identity;
  insert into public.ledger_accounts (type)
  select t from unnest(enum_range(null::public.ledger_account_type)) as t where t <> 'VENDOR_PAYABLE';
  alter table public.ledger_entries enable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions enable trigger ledger_transactions_no_truncate;
end;
$$;
