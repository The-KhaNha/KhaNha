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
