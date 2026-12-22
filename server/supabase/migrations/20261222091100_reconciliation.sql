-- P5 PR 21 (plans/P5_PAYMENTS.md "PR 21 — Reconciliation: the settlement match and its exceptions", roadmap P5.10):
-- each night the reconciler matches a day of the provider's settlement report against our payments and refunds item by
-- item, posts the matched fees, runs ledger_integrity(), and records everything that does not agree as an exception
-- for an operator (GET /api/admin/recon/exceptions). docs/PAYMENTS.md "Reconciliation" has the runbook per kind.

-- One run per provider and day: the key that makes a repeated night change nothing.
create table public.recon_runs (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (char_length(provider) between 1 and 40),
  day date not null,
  matched_count integer not null default 0 check (matched_count >= 0),
  mismatch_count integer not null default 0 check (mismatch_count >= 0),
  fee_paise bigint not null default 0 check (fee_paise >= 0),
  created_at timestamptz not null default now(),
  unique (provider, day)
);

-- Every line of a run: one per report item of the day, and one per payment or refund of ours the report left out.
-- Ours are referenced by value, not by foreign key: the demo reset truncates payments and refunds.
create table public.recon_items (
  id bigint generated always as identity primary key,
  run_id uuid not null references public.recon_runs (id),
  kind text not null check (kind in ('PAYMENT', 'REFUND')),
  status text not null check (status in ('MATCHED', 'MISSING_OURS', 'MISSING_THEIRS', 'AMOUNT_MISMATCH', 'STATE_MISMATCH')),
  gateway_order_id text check (char_length(gateway_order_id) between 1 and 200),
  -- Ours: the refund's id, which is also the provider's idempotency key for it.
  refund_id uuid,
  order_id uuid,
  their_amount_paise bigint,
  our_amount_paise bigint,
  our_state text,
  fee_paise bigint not null default 0 check (fee_paise >= 0)
);
create index recon_items_run_idx on public.recon_items (run_id);

-- What a person must look at. `key` names the problem (kind and what it is about), so the same open problem found
-- again (the next sweep, the next night) is not recorded twice; once resolved, a recurrence is a new row.
create table public.recon_exceptions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind ~ '^[A-Z][A-Z_]{1,39}$'),
  key text not null check (char_length(key) between 1 and 300),
  provider text check (char_length(provider) between 1 and 40),
  run_id uuid references public.recon_runs (id),
  order_id uuid,
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolution_note text check (char_length(resolution_note) between 1 and 500),
  check ((resolved_at is null) = (resolution_note is null))
);
create unique index recon_exceptions_open_key_idx on public.recon_exceptions (key) where resolved_at is null;
create index recon_exceptions_created_at_idx on public.recon_exceptions (created_at desc);

alter table public.recon_runs enable row level security;
alter table public.recon_items enable row level security;
alter table public.recon_exceptions enable row level security;
revoke all on table public.recon_runs, public.recon_items, public.recon_exceptions
  from public, anon, authenticated, service_role;
-- Read by the admin routes; written only by the functions below.
grant select on table public.recon_runs, public.recon_items, public.recon_exceptions to service_role;

-- Resolving one is audited (who, when, the note).
create trigger recon_exceptions_audit
  after update on public.recon_exceptions
  for each row execute function public.audit_row_change('recon_exception.resolved', 'resolved_at', 'resolution_note');

-- An operator's retry of a refund given up as MANUAL_REVIEW is audited, as is the provider paying one after all.
create trigger refunds_audit
  after update on public.refunds
  for each row when (old.state = 'MANUAL_REVIEW' and new.state is distinct from old.state)
  execute function public.audit_row_change('refund.state_changed', 'state');

-- The match's scans of our side by day.
create index payments_paid_at_idx on public.payments (paid_at) where paid_at is not null;
create index refunds_processed_at_idx on public.refunds (processed_at) where processed_at is not null;

-- The fake provider's report (listSettlements) needs when its money moved, and a fee a test can set.
alter table public.fake_gateway_orders
  add column paid_at timestamptz,
  add column fee_paise bigint not null default 0 check (fee_paise >= 0);

-- Rows from before this migration (staging runs the fake): a paid order's and a processed refund's last change is the
-- closest record of when the money moved, so they land on a report day instead of reading as MISSING_THEIRS. One
-- update reading the row as it was: a first update would fire fake_gateway_orders_set_updated_at and leave the
-- second only now() to read (review).
update public.fake_gateway_orders g
   set paid_at = case when g.status = 'PAID' and g.paid_at is null then g.updated_at else g.paid_at end,
       refunds = coalesce((
         select jsonb_object_agg(
                  e.key,
                  case when e.value ->> 'status' = 'PROCESSED' and not e.value ? 'processedAt'
                       then e.value || jsonb_build_object('processedAt', to_jsonb(g.updated_at))
                       else e.value end)
           from jsonb_each(g.refunds) e
       ), g.refunds)
 where (g.status = 'PAID' and g.paid_at is null) or g.refunds <> '{}'::jsonb;

create function public.fake_gateway_orders_paid_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'PAID' and (tg_op = 'INSERT' or old.status is distinct from 'PAID') then
    new.paid_at := coalesce(new.paid_at, now());
  end if;
  return new;
end;
$$;

revoke execute on function public.fake_gateway_orders_paid_at() from public, anon, authenticated, service_role;

create trigger fake_gateway_orders_paid_at
  before insert or update of status on public.fake_gateway_orders
  for each row execute function public.fake_gateway_orders_paid_at();

-- From the body in 20261119151656_fake_gateway.sql; new: a refund records when it was processed (processedAt), the
-- day it appears on in the fake's settlement report.
create or replace function public.fake_gateway_refund(p_id uuid, p_refund_id text, p_amount_paise bigint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_order public.fake_gateway_orders;
  v_refunded bigint;
  v_refund jsonb;
begin
  select * into v_order from public.fake_gateway_orders where id = p_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND', detail = jsonb_build_object('id', p_id)::text;
  end if;

  if v_order.refunds ? p_refund_id then
    return v_order.refunds -> p_refund_id;
  end if;

  select coalesce(sum((r.value ->> 'amountPaise')::bigint), 0) into v_refunded
  from jsonb_each(v_order.refunds) as r;

  if v_order.status <> 'PAID' or p_amount_paise <= 0 or v_refunded + p_amount_paise > v_order.amount_paise then
    raise exception using
      message = 'FAKE_REFUND_REFUSED',
      detail = jsonb_build_object('status', v_order.status, 'refundablePaise', v_order.amount_paise - v_refunded)::text;
  end if;

  v_refund := jsonb_build_object('amountPaise', p_amount_paise, 'status', 'PROCESSED', 'processedAt', now());
  update public.fake_gateway_orders
  set refunds = refunds || jsonb_build_object(p_refund_id, v_refund)
  where id = p_id;
  return v_refund;
end;
$$;

-- Records one provider's day: matches p_report against payments and refunds, posts matched fees, runs
-- ledger_integrity(), and records each mismatch and violation as an exception, all in one transaction. p_report is
-- the provider's items for [p_from − lag, p_to + lag) (jobs/reconcile.ts): those settled inside [p_from, p_to) are the
-- day's lines; the rest only keep a payment of ours confirmed just across midnight from reading as MISSING_THEIRS.
--   p_report: [{ "kind": "PAYMENT" | "REFUND", "gatewayOrderId", "refundId" (ours), "amountPaise", "feePaise",
--               "settledAt" }]
-- Returns null when the day has run already (nothing changes); otherwise { runId, matched, mismatched, feePaise,
-- exceptions: [the exceptions recorded now] }.
create function public.record_settlement(
  p_provider text,
  p_day date,
  p_from timestamptz,
  p_to timestamptz,
  p_report jsonb,
  p_gst_bps integer,
  p_actor jsonb default '{"type": "RECONCILER"}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_item record;
  v_gst bigint;
  v_lines jsonb;
  v_fees bigint := 0;
  v_matched integer;
  v_mismatched integer;
  v_new jsonb;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  if jsonb_typeof(p_report) is distinct from 'array' or p_gst_bps is null or p_gst_bps not between 0 and 10000 then
    raise exception 'record_settlement: a report array and a GST rate are required';
  end if;

  insert into public.recon_runs (provider, day) values (p_provider, p_day)
  on conflict (provider, day) do nothing
  returning id into v_run;
  if v_run is null then
    return null;
  end if;

  with r as (
    select x.kind, x."gatewayOrderId" as gateway_order_id,
           case when x."refundId" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then x."refundId"::uuid end as refund_id,
           x."refundId" as refund_ref, x."amountPaise" as amount_paise,
           coalesce(x."feePaise", 0) as fee_paise, x."settledAt" as settled_at
      from jsonb_to_recordset(p_report) as x(
        kind text, "gatewayOrderId" text, "refundId" text, "amountPaise" bigint, "feePaise" bigint,
        "settledAt" timestamptz
      )
  ),
  day_items as (select * from r where settled_at >= p_from and settled_at < p_to)
  insert into public.recon_items (
    run_id, kind, status, gateway_order_id, refund_id, order_id, their_amount_paise, our_amount_paise, our_state,
    fee_paise
  )
  select v_run, 'PAYMENT',
         case when p.id is null then 'MISSING_OURS'
              when p.amount_paise <> d.amount_paise then 'AMOUNT_MISMATCH'
              when p.state not in ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') then 'STATE_MISMATCH'
              else 'MATCHED' end,
         d.gateway_order_id, null, p.order_id, d.amount_paise, p.amount_paise, p.state::text, d.fee_paise
    from day_items d
    left join public.payments p on p.provider = p_provider and p.gateway_order_id = d.gateway_order_id
   where d.kind = 'PAYMENT'
  union all
  select v_run, 'REFUND',
         case when f.id is null then 'MISSING_OURS'
              when f.amount_paise <> d.amount_paise then 'AMOUNT_MISMATCH'
              when f.state <> 'PROCESSED' then 'STATE_MISMATCH'
              else 'MATCHED' end,
         d.gateway_order_id, d.refund_id, f.order_id, d.amount_paise, f.amount_paise, f.state::text, d.fee_paise
    from day_items d
    left join (public.refunds f join public.payments fp on fp.id = f.payment_id and fp.provider = p_provider)
      on f.id = d.refund_id and fp.gateway_order_id = d.gateway_order_id
   where d.kind = 'REFUND'
  union all
  select v_run, 'PAYMENT', 'MISSING_THEIRS', p.gateway_order_id, null, p.order_id, null, p.amount_paise,
         p.state::text, 0
    from public.payments p
   where p.provider = p_provider and p.paid_at >= p_from and p.paid_at < p_to
     and not exists (select 1 from r where r.kind = 'PAYMENT' and r.gateway_order_id = p.gateway_order_id)
  union all
  select v_run, 'REFUND', 'MISSING_THEIRS', p.gateway_order_id, f.id, f.order_id, null, f.amount_paise,
         f.state::text, 0
    from public.refunds f
    join public.payments p on p.id = f.payment_id
   where p.provider = p_provider and f.processed_at >= p_from and f.processed_at < p_to
     and not exists (
       select 1 from r
        where r.kind = 'REFUND' and r.refund_ref = f.id::text and r.gateway_order_id = p.gateway_order_id
     );

  -- The gateway's fee on each matched payment, and the GST it charges on the fee: an expense, out of clearing.
  for v_item in
    select order_id, gateway_order_id, fee_paise from public.recon_items
     where run_id = v_run and kind = 'PAYMENT' and status = 'MATCHED' and fee_paise > 0
  loop
    v_gst := round(v_item.fee_paise * p_gst_bps / 10000.0)::bigint;
    v_lines := jsonb_build_array(
      jsonb_build_object('account', 'GATEWAY_FEES', 'direction', 'DEBIT', 'amountPaise', v_item.fee_paise),
      jsonb_build_object('account', 'GATEWAY_CLEARING', 'direction', 'CREDIT', 'amountPaise', v_item.fee_paise + v_gst)
    );
    if v_gst > 0 then
      v_lines := v_lines || jsonb_build_object('account', 'GATEWAY_FEES', 'direction', 'DEBIT', 'amountPaise', v_gst);
    end if;
    perform public.post_journal(
      'GATEWAY_FEE', v_item.order_id, v_lines, 'GATEWAY_FEE:' || v_item.order_id, v_item.gateway_order_id
    );
    v_fees := v_fees + v_item.fee_paise + v_gst;
  end loop;

  select count(*) filter (where status = 'MATCHED'), count(*) filter (where status <> 'MATCHED')
    into v_matched, v_mismatched
    from public.recon_items where run_id = v_run;
  update public.recon_runs
     set matched_count = v_matched, mismatch_count = v_mismatched, fee_paise = v_fees
   where id = v_run;

  with found as (
    select i.status as kind,
           i.status || ':' || p_provider || ':' || i.kind || ':' || coalesce(i.refund_id::text, i.gateway_order_id) as key,
           i.order_id,
           jsonb_strip_nulls(jsonb_build_object(
             'day', p_day, 'item', i.kind, 'gatewayOrderId', i.gateway_order_id, 'refundId', i.refund_id,
             'theirAmountPaise', i.their_amount_paise, 'ourAmountPaise', i.our_amount_paise, 'ourState', i.our_state
           )) as detail
      from public.recon_items i
     where i.run_id = v_run and i.status <> 'MATCHED'
    union all
    select l.violation, l.violation || ':' || l.ref_id, null::uuid, l.detail || jsonb_build_object('refId', l.ref_id)
      from public.ledger_integrity() l
  ),
  ins as (
    insert into public.recon_exceptions (kind, key, provider, run_id, order_id, detail)
    select f.kind, f.key, p_provider, v_run, f.order_id, f.detail from found f
    on conflict (key) where resolved_at is null do nothing
    returning recon_exceptions.id, recon_exceptions.kind, recon_exceptions.order_id, recon_exceptions.detail
  )
  select coalesce(
           jsonb_agg(jsonb_build_object('id', ins.id, 'kind', ins.kind, 'orderId', ins.order_id, 'detail', ins.detail)),
           '[]'::jsonb
         )
    into v_new
    from ins;

  return jsonb_build_object(
    'runId', v_run, 'matched', v_matched, 'mismatched', v_mismatched, 'feePaise', v_fees, 'exceptions', v_new
  );
end;
$$;

revoke execute on function public.record_settlement(text, date, timestamptz, timestamptz, jsonb, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_settlement(text, date, timestamptz, timestamptz, jsonb, integer, jsonb)
  to service_role;

-- The sweep's bug check: a REJECTED or CANCELLED order whose payment is still wholly PAID, with no refund asked for and
-- no cancellation fee kept. Nothing heals it: each is recorded once (resolved or not, it is never recorded again) and
-- returned for the reconciler's error line.
-- ponytail: scans every REJECTED/CANCELLED paid order each run; bound it by updated_at if those reach the hundred
-- thousands.
create function public.record_unrefunded_orders(p_limit integer default 100)
returns table (exception_id uuid, order_id uuid, order_number integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with found as (
    select o.id, o.order_number, o.status, p.amount_paise
      from public.orders o
      join public.payments p on p.order_id = o.id and p.state = 'PAID'
     where o.status in ('REJECTED', 'CANCELLED')
       and not exists (select 1 from public.refunds f where f.order_id = o.id)
       and not exists (
         select 1 from public.ledger_transactions t where t.order_id = o.id and t.kind = 'CANCELLATION_FEE'
       )
       and not exists (select 1 from public.recon_exceptions e where e.key = 'PAID_ORDER_NOT_REFUNDED:' || o.id)
     limit p_limit
  ),
  ins as (
    insert into public.recon_exceptions (kind, key, order_id, detail)
    select 'PAID_ORDER_NOT_REFUNDED', 'PAID_ORDER_NOT_REFUNDED:' || f.id, f.id,
           jsonb_build_object('orderNumber', f.order_number, 'status', f.status, 'paidPaise', f.amount_paise)
      from found f
    on conflict (key) where resolved_at is null do nothing
    returning recon_exceptions.id, recon_exceptions.order_id, (recon_exceptions.detail ->> 'orderNumber')::integer
  )
  select * from ins;
end;
$$;

revoke execute on function public.record_unrefunded_orders(integer) from public, anon, authenticated;
grant execute on function public.record_unrefunded_orders(integer) to service_role;

-- An admin closes an exception with a note (audited by recon_exceptions_audit). false for one already resolved: a
-- repeat changes nothing. NOT_FOUND for an unknown id.
create function public.resolve_recon_exception(
  p_id uuid,
  p_note text,
  p_actor jsonb,
  p_request_id text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resolved_at timestamptz;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  select resolved_at into v_resolved_at from public.recon_exceptions where id = p_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_resolved_at is not null then
    return false;
  end if;
  update public.recon_exceptions
     set resolved_at = now(), resolved_by = (p_actor ->> 'id')::uuid, resolution_note = btrim(p_note)
   where id = p_id;
  return true;
end;
$$;

revoke execute on function public.resolve_recon_exception(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.resolve_recon_exception(uuid, text, jsonb, text) to service_role;

-- An admin sends a MANUAL_REVIEW refund back to the worker: REQUESTED (audited by refunds_audit) and refund.requested,
-- whose job gets REFUND_MAX_ATTEMPTS fresh attempts. false for one already REQUESTED or PROCESSING (a repeat);
-- NOT_FOUND for an unknown id; INVALID_STATUS_TRANSITION for one PROCESSED.
create function public.retry_refund(p_refund_id uuid, p_actor jsonb, p_request_id text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  select r.state, r.order_id, r.reason, o.store_id into v_refund
    from public.refunds r
    join public.orders o on o.id = r.order_id
   where r.id = p_refund_id
     for update of r;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_refund.state in ('REQUESTED', 'PROCESSING') then
    return false;
  end if;
  if v_refund.state <> 'MANUAL_REVIEW' then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION', detail = jsonb_build_object('state', v_refund.state)::text;
  end if;
  update public.refunds set state = 'REQUESTED' where id = p_refund_id;
  perform public.emit_event(
    'refund.requested', 'refund', p_refund_id, v_refund.store_id,
    jsonb_build_object('orderId', v_refund.order_id, 'reason', v_refund.reason), p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.retry_refund(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.retry_refund(uuid, jsonb, text) to service_role;

-- The nightly match: recon.settlement for yesterday (the day in India, where the providers report). A function, so a
-- test emits one without waiting for cron.
create function public.emit_recon_settlement(p_now timestamptz default now())
returns uuid
language sql
security definer
set search_path = ''
as $$
  select public.emit_event(
    'recon.settlement', 'recon', gen_random_uuid(), null,
    jsonb_build_object('day', ((p_now at time zone 'Asia/Kolkata')::date - 1)::text),
    '{"type": "SCHEDULER"}'::jsonb, null
  );
$$;

revoke execute on function public.emit_recon_settlement(timestamptz) from public, anon, authenticated;
grant execute on function public.emit_recon_settlement(timestamptz) to service_role;

-- 22:07 UTC is 03:37 IST, after the night's purges.
select cron.schedule(
  'recon-settlement', '7 22 * * *',
  $$select public.emit_recon_settlement() where public.processes_handle(array['reconciler:recon.settlement'])$$
);

-- mark_refund_processed takes the actor and request id like every transition function, so a refund the reconciler
-- finds paid is recorded as RECONCILER (review); the worker and the webhook keep SYSTEM, the default. From the body in
-- 20261220100100_refunds.sql with only those two changed; dropped and created in this one transaction, and a caller
-- passing the first two arguments (the API deployed before this) still reaches it.
drop function public.mark_refund_processed(uuid, text);
create function public.mark_refund_processed(
  p_refund_id uuid,
  p_gateway_refund_id text,
  p_actor jsonb default '{"type": "SYSTEM"}'::jsonb,
  p_request_id text default null
)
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
    jsonb_build_object('orderId', v_refund.order_id), p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.mark_refund_processed(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.mark_refund_processed(uuid, text, jsonb, text) to service_role;
