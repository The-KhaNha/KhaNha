-- P5 PR 20 (plans/P5_PAYMENTS.md "PR 20 — The reconciler: its process and its sweeps", roadmap P5.10): the third
-- process's queue and its ten-minute schedule. The reconciler (src/reconciler.ts) consumes q_reconciliation; each
-- recon.sweep looks for money a lost signal left behind and heals it through the functions a webhook or a job would
-- have used, as actor RECONCILER. docs/PAYMENTS.md "Reconciliation" and docs/JOBS.md "The reconciler" describe it.

select pgmq.create('q_reconciliation');
insert into public.event_subscriptions (event_type, queue_name) values ('recon.*', 'q_reconciliation');

-- The schedule's tick: one recon.sweep. A function, so a test emits one without waiting for cron. pgmq shows the
-- message to one reader at a time, so two reconcilers never run the same sweep at once.
create function public.emit_recon_sweep()
returns uuid
language sql
security definer
set search_path = ''
as $$
  select public.emit_event(
    'recon.sweep', 'recon', gen_random_uuid(), null, '{}'::jsonb, '{"type": "SCHEDULER"}'::jsonb, null
  );
$$;

revoke execute on function public.emit_recon_sweep() from public, anon, authenticated;
grant execute on function public.emit_recon_sweep() to service_role;

-- The reconciler beats too (deployment-aware activation, 20261221160000_order_deadlines.sql): its jobs are queued only
-- while one is running, so a host without it (or rolled back past it) queues nothing it would never read.
alter table public.process_heartbeats
  drop constraint process_heartbeats_process_check,
  add constraint process_heartbeats_process_check check (process in ('api', 'worker', 'reconciler'));

select cron.schedule(
  'recon-sweep', '*/10 * * * *',
  $$select public.emit_recon_sweep() where public.processes_handle(array['reconciler:recon.sweep'])$$
);

-- The settlement sweep's scan: handed-over or expired orders that never settled.
create index orders_unsettled_idx on public.orders (updated_at)
  where settled_at is null and status in ('COLLECTED', 'EXPIRED');

-- COLLECTED or EXPIRED orders still unsettled p_after after their last move (collect_order and expire_order settle in
-- their own transaction, so one here is an order moved by a path that did not): post_order_settled, once each.
-- Locked rows (a collection in flight, a second reconciler) are skipped for the next run. Returns how many it settled.
create function public.settle_unsettled_orders(
  p_now timestamptz,
  p_after interval,
  p_limit integer,
  p_actor jsonb default '{"type": "RECONCILER"}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_count integer := 0;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  for v_order_id in
    select id from public.orders
     where settled_at is null and status in ('COLLECTED', 'EXPIRED') and updated_at <= p_now - p_after
     order by updated_at
     limit p_limit
       for update skip locked
  loop
    if public.post_order_settled(v_order_id) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.settle_unsettled_orders(timestamptz, interval, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.settle_unsettled_orders(timestamptz, interval, integer, jsonb) to service_role;

-- Emits refund.requested again for a REQUESTED or PROCESSING refund whose job is gone (dead-lettered, or lost with a
-- queue purge): only when no refund.requested for it is still in q_payments, waiting or in flight. The refund's lock
-- (skip locked) and that check keep two reconcilers from queueing it twice. true when it emitted.
create function public.requeue_refund(p_refund_id uuid, p_actor jsonb default '{"type": "RECONCILER"}'::jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund record;
begin
  select r.id, r.order_id, r.reason, o.store_id into v_refund
    from public.refunds r
    join public.orders o on o.id = r.order_id
   where r.id = p_refund_id and r.state in ('REQUESTED', 'PROCESSING')
     for update of r skip locked;
  if not found then
    return false;
  end if;
  if exists (
    select 1 from pgmq.q_q_payments
     where message ->> 'type' = 'refund.requested' and message ->> 'aggregateId' = p_refund_id::text
  ) then
    return false;
  end if;
  -- Touched, so the sweep's age test skips it until this message has had its chance.
  update public.refunds set updated_at = now() where id = p_refund_id;
  perform public.emit_event(
    'refund.requested', 'refund', p_refund_id, v_refund.store_id,
    jsonb_build_object('orderId', v_refund.order_id, 'reason', v_refund.reason), p_actor, null
  );
  return true;
end;
$$;

revoke execute on function public.requeue_refund(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.requeue_refund(uuid, jsonb) to service_role;
