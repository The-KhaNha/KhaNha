-- The gateway's fee on a payment the nightly match found unconfirmed (STATE_MISMATCH) is posted once the payment is
-- confirmed (the user, 22 December 2026): the provider took it whatever our state was. The reconciler's sweep calls
-- this every ten minutes; each fee posts once (post_journal's key GATEWAY_FEE:<order>, the one the match uses for a
-- MATCHED payment) and the exception the match recorded is closed, as the reconciler, saying why.
create function public.post_late_gateway_fees(
  p_gst_bps integer,
  p_limit integer,
  p_actor jsonb default '{"type": "RECONCILER"}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_gst bigint;
  v_lines jsonb;
  v_posted integer := 0;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  for v_item in
    select distinct on (i.order_id) i.order_id, i.gateway_order_id, i.fee_paise, r.provider
      from public.recon_items i
      join public.recon_runs r on r.id = i.run_id
      join public.payments p
        on p.order_id = i.order_id and p.provider = r.provider and p.gateway_order_id = i.gateway_order_id
     where i.kind = 'PAYMENT' and i.status = 'STATE_MISMATCH' and i.fee_paise > 0
       and p.state in ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
       and not exists (
         select 1 from public.ledger_transactions t where t.idempotency_key = 'GATEWAY_FEE:' || i.order_id
       )
     order by i.order_id, r.day
     limit p_limit
  loop
    -- Two sweeps at once may pick the same order: one at a time per order, and the second finds it posted and counts
    -- nothing (post_journal alone would return the first posting, and this would count it twice; review).
    perform pg_advisory_xact_lock(hashtextextended('GATEWAY_FEE:' || v_item.order_id::text, 0));
    if exists (
      select 1 from public.ledger_transactions t where t.idempotency_key = 'GATEWAY_FEE:' || v_item.order_id
    ) then
      continue;
    end if;
    -- As record_settlement posts a MATCHED payment's fee: the fee and the GST on it, an expense out of clearing.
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
    update public.recon_exceptions
       set resolved_at = now(),
           resolution_note = 'Confirmed after the match; its gateway fee was posted by the reconciler.'
     where key = 'STATE_MISMATCH:' || v_item.provider || ':PAYMENT:' || v_item.gateway_order_id
       and resolved_at is null;
    v_posted := v_posted + 1;
  end loop;
  return v_posted;
end;
$$;

revoke execute on function public.post_late_gateway_fees(integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.post_late_gateway_fees(integer, integer, jsonb) to service_role;

-- The nightly match assigns each report line to the day we confirmed it, falling back to the provider's time while we
-- have not (review of #327): Razorpay's report carries creation times, so a refund processed days after it was made, or
-- a payment captured after midnight, would otherwise belong to no day's match. Unchanged otherwise (as in
-- 20261222091100_reconciliation.sql); its grants stand.
create or replace function public.record_settlement(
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
  -- A line belongs to the day we confirmed it (paid_at, processed_at), the provider's time only while we have not:
  -- Razorpay stamps a payment and a refund with their creation, and a refund is processed days later (review).
  day_items as (
    select r.*
      from r
      left join public.payments p
        on r.kind = 'PAYMENT' and p.provider = p_provider and p.gateway_order_id = r.gateway_order_id
      left join public.refunds f on r.kind = 'REFUND' and f.id = r.refund_id
     where coalesce(case r.kind when 'PAYMENT' then p.paid_at else f.processed_at end, r.settled_at) >= p_from
       and coalesce(case r.kind when 'PAYMENT' then p.paid_at else f.processed_at end, r.settled_at) < p_to
  )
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

-- The late-fee scan reads only unconfirmed payments with a fee (review).
create index recon_items_late_fee_idx on public.recon_items (order_id, run_id)
  where kind = 'PAYMENT' and status = 'STATE_MISMATCH' and fee_paise > 0;
