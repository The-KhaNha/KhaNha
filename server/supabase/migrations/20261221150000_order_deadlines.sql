-- P5 PR 18 (plans/P5_PAYMENTS.md "PR 18 — The promise, the breach, the pickup window, settlement", roadmap P5.9,
-- P5.6): what the café promised and when it broke the promise, how long a READY order waits at the counter, and the
-- store's share settling when the order is handed over or its window ends. docs/PAYMENTS.md "Settlement" and
-- docs/JOBS.md "Order deadlines" describe them.

alter table public.orders
  -- When detect_sla_breaches found the order still PLACED or PREPARING past its sla_deadline (null: never late).
  add column sla_breached_at timestamptz,
  -- When staff marked it READY (ready_order), and until when it waits at the counter before it EXPIREs.
  add column ready_at timestamptz,
  add column pickup_deadline timestamptz,
  -- When the store's share moved to it (post_order_settled): once, at COLLECTED or at EXPIRED, whichever came first.
  add column settled_at timestamptz;

alter table public.stores
  add column pickup_window_minutes integer not null default 30 check (pickup_window_minutes between 10 and 240);

-- Orders already READY when this ships get their window from when they were last moved (updated_at: marking READY,
-- or a wrong pickup code since), so none waits for ever unsettled; one whose window has passed expires on the first
-- sweep, and the store is paid.
-- The trigger off for the backfill, as in 20261102183832_money_paise.sql: updated_at is when the order last moved, and a
-- backfill is not a move.
alter table public.orders disable trigger orders_set_updated_at;
update public.orders o
   set ready_at = coalesce(o.ready_at, o.updated_at),
       pickup_deadline = o.updated_at + make_interval(mins => s.pickup_window_minutes)
  from public.stores s
 where s.id = o.store_id and o.status = 'READY' and o.pickup_deadline is null;
alter table public.orders enable trigger orders_set_updated_at;

-- The two sweeps' scans, the shape of orders_acceptance_deadline_idx: only the rows each one may still act on.
create index orders_sla_deadline_idx on public.orders (sla_deadline)
  where status in ('PLACED', 'PREPARING') and sla_breached_at is null;
create index orders_pickup_deadline_idx on public.orders (pickup_deadline) where status = 'READY';

-- The store's share of a handed-over or expired order: what the order still holds in CUSTOMER_FUNDS (its payment less
-- every refund and fee already taken out) goes to the store's VENDOR_PAYABLE, less the commission snapshotted at
-- payment, which goes to PLATFORM_REVENUE. Only an order with a paid payment row has money (plans/P5_PAYMENTS.md
-- "Cross-cutting decisions"): any other order moves no money. Once: settled_at, set here under the order's lock, makes
-- a second call (an expired order collected late) return false, and the posting's idempotency key backs it up.
create function public.post_order_settled(p_order_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_order record;
  v_held bigint;
  v_commission bigint;
  v_lines jsonb;
begin
  select status, store_id, commission_bps, settled_at, order_number into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.settled_at is not null then
    return false;
  end if;
  if v_order.status not in ('COLLECTED', 'EXPIRED') then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;
  -- An order with no paid payment has nothing to settle; it is stamped all the same, so nothing (the reconciler, a
  -- late collection) looks at it again.
  if exists (
    select 1 from public.payments where order_id = p_order_id and state in ('PAID', 'PARTIALLY_REFUNDED')
  ) then
    select coalesce(sum(case e.direction when 'CREDIT' then e.amount_paise else -e.amount_paise end), 0)
      into v_held
      from public.ledger_transactions t
      join public.ledger_entries e on e.transaction_id = t.id
      join public.ledger_accounts a on a.id = e.account_id
     where t.order_id = p_order_id and a.type = 'CUSTOMER_FUNDS';

    if v_held > 0 then
      v_commission := round(v_held * coalesce(v_order.commission_bps, 0) / 10000.0)::bigint;
      v_lines := jsonb_build_array(
        jsonb_build_object('account', 'CUSTOMER_FUNDS', 'direction', 'DEBIT', 'amountPaise', v_held)
      );
      if v_held - v_commission > 0 then
        v_lines := v_lines || jsonb_build_object(
          'account', 'VENDOR_PAYABLE', 'storeId', v_order.store_id, 'direction', 'CREDIT',
          'amountPaise', v_held - v_commission
        );
      end if;
      if v_commission > 0 then
        v_lines := v_lines || jsonb_build_object(
          'account', 'PLATFORM_REVENUE', 'direction', 'CREDIT', 'amountPaise', v_commission
        );
      end if;
      perform public.post_journal('ORDER_SETTLED', p_order_id, v_lines, 'ORDER_SETTLED:' || p_order_id);
    end if;
  end if;
  update public.orders set settled_at = now() where id = p_order_id;
  return true;
end;
$$;

revoke execute on function public.post_order_settled(uuid) from public, anon, authenticated;
grant execute on function public.post_order_settled(uuid) to service_role;

-- update_order_status (20261123073841_cancel_lock_order_and_event_clock.sql), with READY recording ready_at and
-- pickup_deadline in the same transaction. Otherwise unchanged.
create or replace function public.update_order_status(
  p_order_id uuid,
  p_next_status public.order_status,
  p_from_statuses public.order_status[],
  p_actor jsonb default null,
  p_request_id text default null
)
-- true when the status changed, false for a repeat (the API logs the two apart, as it does an idempotent replay).
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_current record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- Locked: a second request for the same order waits here, then sees the first one's status (and the event's `from`
  -- is the status this transition really left).
  select status, order_number, store_id into v_current from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  -- A repeat of a transition that already happened (a retried request, two staff pressing READY) changes nothing,
  -- emits nothing and moves no stock. Only for a status some transition leads to: the API passes the statuses it may
  -- come from (its ALLOWED_TRANSITIONS), none for PLACED, so PLACED → PLACED stays an invalid transition.
  if v_current.status = p_next_status and cardinality(p_from_statuses) > 0 then
    return false;
  end if;

  if not (v_current.status = any (p_from_statuses)) then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_current.order_number, 'status', v_current.status)::text;
  end if;

  update public.orders set status = p_next_status where id = p_order_id;

  -- READY starts the counter's clock: the store's pickup window from now (expire_pickup_windows ends it). Here, not in
  -- a function of its own, so every path to READY (the API deployed before this one too) sets it.
  if p_next_status = 'READY' then
    update public.orders o
       set ready_at = now(),
           pickup_deadline = now() + make_interval(mins => s.pickup_window_minutes)
      from public.stores s
     where o.id = p_order_id and s.id = o.store_id;
  end if;

  if p_next_status = 'CANCELLED' then
    -- In id order, as place_order takes them: two transactions that lock the same items in one order cannot deadlock.
    -- Only the rows the restock updates, in the restock's own mode: FOR NO KEY UPDATE does not wait on the FOR KEY
    -- SHARE a placement's order_items foreign key takes (FOR UPDATE would, and could deadlock on an untracked item).
    perform 1
      from public.menu_items
     where id in (select menu_item_id from public.order_items where order_id = p_order_id and reserved_quantity > 0)
       and stock_quantity is not null
     order by id
       for no key update;
    -- Only what this order took goes back: an item untracked when ordered reserved nothing, even if it is tracked
    -- now. An item untracked now (stock null) is left alone.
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
  end if;

  perform public.emit_event(
    'order.' || lower(p_next_status::text), 'order', p_order_id, v_current.store_id,
    jsonb_build_object('orderNumber', v_current.order_number, 'from', v_current.status, 'to', p_next_status),
    p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function
  public.update_order_status(uuid, public.order_status, public.order_status[], jsonb, text)
from public, anon, authenticated;

grant execute on function
  public.update_order_status(uuid, public.order_status, public.order_status[], jsonb, text)
to service_role;

-- The pickup window ended with the order still at the counter: READY → EXPIRED (order.expired), and the store is paid
-- as if it had been collected (the food was made). true when it moved now; false for a repeat.
create function public.expire_order(p_order_id uuid, p_actor jsonb default null, p_request_id text default null)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if not public.update_order_status(p_order_id, 'EXPIRED', array['READY']::public.order_status[], p_actor, p_request_id)
  then
    return false;
  end if;
  perform public.post_order_settled(p_order_id);
  return true;
end;
$$;

revoke execute on function public.expire_order(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.expire_order(uuid, jsonb, text) to service_role;

-- P6's collect_order (20261202150451_pickup.sql), unchanged in what it checks and returns (COLLECTED, REPEATED,
-- WRONG_CODE, LOCKED), now settling the store's share in the same transaction: from READY it settles; from EXPIRED
-- (collected late) post_order_settled finds it already settled and moves no money.
create or replace function public.collect_order(
  p_order_id uuid,
  p_method text,
  p_code_ok boolean,
  p_from_statuses public.order_status[],
  p_actor jsonb default null,
  p_request_id text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_order record;
begin
  if p_method is null or p_method not in ('QR', 'CODE', 'MANUAL') then
    raise exception using message = 'VALIDATION_ERROR';
  end if;

  select status, pickup_failed_attempts into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.status = 'COLLECTED' then
    return 'REPEATED';
  end if;

  if p_method <> 'MANUAL' and v_order.status = any (p_from_statuses) then
    if v_order.pickup_failed_attempts >= 5 then
      return 'LOCKED';
    end if;
    if not coalesce(p_code_ok, false) then
      update public.orders set pickup_failed_attempts = pickup_failed_attempts + 1 where id = p_order_id;
      return 'WRONG_CODE';
    end if;
  end if;

  if not public.update_order_status(p_order_id, 'COLLECTED', p_from_statuses, p_actor, p_request_id) then
    return 'REPEATED';
  end if;
  update public.orders set pickup_method = p_method, pickup_verified_at = now() where id = p_order_id;
  perform public.post_order_settled(p_order_id);
  return 'COLLECTED';
end;
$$;

-- cancel_order (20261221051000_cancel_order_v2.sql), with one more case of the café's fault: after detect_sla_breaches
-- flagged the order late, the customer's cancel refunds 100% whatever p_refund_percent says (the API sends 100 too, and
-- allows the cancel whatever the policy's window), as an SLA_BREACH refund. Same signature, so the grants stand;
-- restated below.
create or replace function public.cancel_order(
  p_order_id uuid,
  p_expected_status public.order_status,
  p_by text,
  p_refund_percent integer,
  p_reason text default null,
  p_note text default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
-- Definer: return_order_stock, request_refund and post_journal are not the API's to call.
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_payment record;
  v_percent integer;
  v_left bigint;
  v_refund bigint;
  v_fee bigint;
  v_commission bigint;
  v_lines jsonb;
begin
  if p_by is null or p_by not in ('CUSTOMER', 'STORE') then
    raise exception 'cancel_order: % is not who cancels', p_by;
  end if;
  if p_refund_percent is null or p_refund_percent not between 0 and 100 then
    raise exception 'cancel_order: % is not a refund percentage', p_refund_percent;
  end if;
  if p_by = 'STORE' and (p_reason is null or p_reason not in ('OUT_OF_STOCK', 'TOO_BUSY', 'CLOSING', 'OTHER')) then
    raise exception 'cancel_order: % is not a store''s reason', p_reason;
  end if;
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The order, then its items, then its payment, as reject_order takes them.
  select status, order_number, store_id, total_paise, commission_bps, sla_breached_at into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.status = 'CANCELLED' then
    return false;
  end if;
  if (p_expected_status is not null and v_order.status <> p_expected_status)
     or not (v_order.status = any (case p_by
       when 'CUSTOMER' then array['AWAITING_ACCEPTANCE', 'PLACED', 'PREPARING']::public.order_status[]
       else array['PLACED', 'PREPARING']::public.order_status[] end)) then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  -- The café's fault: its own cancel, one before it accepted, or one after it broke its promise (sla_breached_at).
  v_percent := case
    when p_by = 'STORE' or v_order.status = 'AWAITING_ACCEPTANCE' or v_order.sla_breached_at is not null then 100
    else p_refund_percent
  end;
  if v_order.status in ('AWAITING_ACCEPTANCE', 'PLACED') then
    perform public.return_order_stock(p_order_id);
  end if;
  update public.orders
     set status = 'CANCELLED',
         status_reason = case when p_by = 'STORE' then p_reason else 'CUSTOMER_CANCELLED' end,
         status_note = case when p_by = 'STORE' then nullif(btrim(p_note), '') end
   where id = p_order_id;

  select id, amount_paise into v_payment
    from public.payments
   where order_id = p_order_id and state in ('PAID', 'PARTIALLY_REFUNDED')
     for update;
  if found then
    select v_payment.amount_paise - coalesce(sum(amount_paise), 0) into v_left
      from public.refunds where payment_id = v_payment.id;
    v_refund := least(v_left, round(v_order.total_paise * v_percent / 100.0)::bigint);
    if v_refund > 0 then
      perform public.request_refund(
        p_order_id, v_refund,
        case
          when p_by = 'STORE' then 'STORE_CANCELLED'
          when v_order.sla_breached_at is not null then 'SLA_BREACH'
          else 'CUSTOMER_CANCELLED'
        end::public.refund_reason,
        p_actor, p_request_id
      );
    end if;
    v_fee := v_left - v_refund;
    if v_fee > 0 then
      v_commission := round(v_fee * coalesce(v_order.commission_bps, 0) / 10000.0)::bigint;
      v_lines := jsonb_build_array(
        jsonb_build_object('account', 'CUSTOMER_FUNDS', 'direction', 'DEBIT', 'amountPaise', v_fee)
      );
      if v_fee - v_commission > 0 then
        v_lines := v_lines || jsonb_build_object(
          'account', 'VENDOR_PAYABLE', 'storeId', v_order.store_id, 'direction', 'CREDIT',
          'amountPaise', v_fee - v_commission
        );
      end if;
      if v_commission > 0 then
        v_lines := v_lines || jsonb_build_object(
          'account', 'PLATFORM_REVENUE', 'direction', 'CREDIT', 'amountPaise', v_commission
        );
      end if;
      perform public.post_journal('CANCELLATION_FEE', p_order_id, v_lines, 'CANCELLATION_FEE:' || p_order_id);
    end if;
  end if;

  perform public.emit_event(
    'order.cancelled', 'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'CANCELLED',
                       'by', p_by, 'reason', case when p_by = 'STORE' then p_reason else 'CUSTOMER_CANCELLED' end),
    p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function
  public.cancel_order(uuid, public.order_status, text, integer, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function
  public.cancel_order(uuid, public.order_status, text, integer, text, text, jsonb, text)
  to service_role;

-- Orders the café is late with: PLACED or PREPARING past their sla_deadline (confirm_payment's promise plus the
-- store's buffer). Each is flagged once, with order.sla_breached; from then on its customer may cancel for a full
-- refund whatever the policy says (order.service customerCancel). Time and batch size are parameters, as for
-- expire_holds, so tests choose them. Returns how many it flagged.
create function public.detect_sla_breaches(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_order record;
  v_count integer := 0;
begin
  perform set_config('app.actor', '{"type": "SCHEDULER"}', true);
  perform set_config('app.request_id', '', true);
  for v_order in
    select id, order_number, store_id, status
      from public.orders
     where status in ('PLACED', 'PREPARING') and sla_breached_at is null and sla_deadline <= p_now
     order by sla_deadline
     limit p_limit
       for update skip locked
  loop
    update public.orders set sla_breached_at = p_now where id = v_order.id;
    perform public.emit_event(
      'order.sla_breached', 'order', v_order.id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status),
      '{"type": "SCHEDULER"}'::jsonb, null
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.detect_sla_breaches(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.detect_sla_breaches(timestamptz, integer) to service_role;

-- READY orders whose pickup window has ended become EXPIRED and settle (expire_order). Returns how many it expired.
create function public.expire_pickup_windows(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_count integer := 0;
begin
  for v_order_id in
    select id
      from public.orders
     where status = 'READY' and pickup_deadline <= p_now
     order by pickup_deadline
     limit p_limit
       for update skip locked
  loop
    if public.expire_order(v_order_id, '{"type": "SCHEDULER"}'::jsonb, null) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.expire_pickup_windows(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.expire_pickup_windows(timestamptz, integer) to service_role;

-- Jobs of their own, as acceptance-deadlines is (20261220164500_acceptance.sql): inside run_order_deadlines, one
-- failing sweep would undo the minute's expired holds with it.
-- Deployment-aware activation (docs/JOBS.md "Jobs that wait for their processes"). A release's migrations run before its
-- containers start (docs/DEPLOYMENT.md), and a rollback leaves the new schema under the old containers: a job that
-- emits an event the running worker has no template for loses the push (the old worker acknowledges it), and a breach
-- the running API does not honour is a refund promise it refuses. So each process records what it handles
-- (process_heartbeats, every PROCESS_HEARTBEAT_SECONDS from server/src/utils/heartbeat.ts), and a job that needs a
-- newer process skips its tick until one has beaten recently. Nothing is lost by waiting: the next tick picks it up.
create table public.process_heartbeats (
  process text primary key constraint process_heartbeats_process_check check (process in ('api', 'worker')),
  version text not null,
  -- The worker's are the event types it has notification templates for; the API's are named behaviours
  -- (utils/heartbeat.ts API_CAPABILITIES).
  capabilities text[] not null default '{}',
  seen_at timestamptz not null default now()
);
alter table public.process_heartbeats enable row level security;
revoke all on table public.process_heartbeats from public, anon, authenticated;
grant select, insert, update, delete on table public.process_heartbeats to service_role;

-- seen_at is the database's clock, not the process's.
create function public.record_heartbeat(p_process text, p_version text, p_capabilities text[])
returns void
language sql
set search_path = ''
as $$
  insert into public.process_heartbeats (process, version, capabilities, seen_at)
  values (p_process, p_version, p_capabilities, now())
  on conflict (process) do update
    set version = excluded.version, capabilities = excluded.capabilities, seen_at = excluded.seen_at;
$$;

revoke execute on function public.record_heartbeat(text, text, text[]) from public, anon, authenticated;
grant execute on function public.record_heartbeat(text, text, text[]) to service_role;

-- Whether every need, '<process>:<capability>', is met by that process having beaten within p_max_age (four beats:
-- one missed beat or a slow restart does not pause a job, a stopped or rolled-back process does within minutes).
create function public.processes_handle(p_needs text[], p_max_age interval default interval '2 minutes')
returns boolean
language sql
stable
set search_path = ''
as $$
  select not exists (
    select 1
      from unnest(p_needs) as need
     where not exists (
       select 1
         from public.process_heartbeats h
        where h.process = split_part(need, ':', 1)
          and substr(need, strpos(need, ':') + 1) = any (h.capabilities)
          and h.seen_at > now() - p_max_age
     )
  );
$$;

revoke execute on function public.processes_handle(text[], interval) from public, anon, authenticated;
grant execute on function public.processes_handle(text[], interval) to service_role;

-- A false WHERE skips the call (process-heartbeats.test.ts runs these commands as cron.job holds them). A breach waits for
-- the API that honours its full-refund cancel, never for the worker: the breach is the customer's right, and a worker
-- that is down must not let a late order reach READY unflagged. The order page offers that cancel from sla_breached_at,
-- so a push lost to an older worker loses no right. An expiry waits for the worker that tells the customer.
select cron.schedule(
  'sla-breaches', '* * * * *',
  $$select public.detect_sla_breaches(now()) where public.processes_handle(array['api:cancel.sla_breach'])$$
);
select cron.schedule(
  'pickup-windows', '* * * * *',
  $$select public.expire_pickup_windows(now()) where public.processes_handle(array['worker:order.expired'])$$
);

-- A message the worker reads only after p_delay_seconds (the pickup reminder, queued on order.ready for ten minutes
-- before the window ends). Security definer and granted to service_role only, like the queue_* wrappers
-- (20261024192953_queue_wrappers.sql), so the pgmq schema stays closed to every API role.
create function public.queue_send_delayed(p_queue text, p_message jsonb, p_delay_seconds integer)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_delay_seconds is null or p_delay_seconds not between 0 and 86400 then
    raise exception using message = 'VALIDATION_ERROR';
  end if;
  -- Only what it exists for: a pickup reminder on the notification queue. Any other queue or message goes through
  -- emit_event, which records the event and routes it by subscription.
  if p_queue is distinct from 'q_notifications' or p_message ->> 'type' is distinct from 'pickup.reminder' then
    raise exception using message = 'VALIDATION_ERROR';
  end if;
  return (select pgmq.send(p_queue, p_message, p_delay_seconds));
end;
$$;

revoke execute on function public.queue_send_delayed(text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.queue_send_delayed(text, jsonb, integer) to service_role;

-- Every store setting stays audited (20261220170000_store_settings_audit_all.sql): the pickup window joins the list.
drop trigger stores_settings_audit on public.stores;
create trigger stores_settings_audit
  after update of max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close,
    staff_can_edit_stock, prep_group_minutes, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders,
    eta_queue_minutes, eta_buffer_minutes, eta_max_minutes, acceptance_mode, acceptance_timeout_seconds,
    sla_buffer_minutes, banner_auto_off, pickup_window_minutes
  on public.stores
  for each row execute function public.audit_row_change(
    'store_settings.changed', 'max_quantity_per_item', 'low_stock_threshold', 'staff_order_list_limit',
    'last_order_minutes_before_close', 'staff_can_edit_stock', 'prep_group_minutes', 'eta_base_minutes',
    'eta_extra_item_minutes', 'eta_parallel_orders', 'eta_queue_minutes', 'eta_buffer_minutes', 'eta_max_minutes',
    'acceptance_mode', 'acceptance_timeout_seconds', 'sla_buffer_minutes', 'banner_auto_off', 'pickup_window_minutes'
  );

-- From 20261216131356_prep_group_minutes.sql; new: the template carries the acceptance and deadline settings
-- (acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes, pickup_window_minutes). banner_auto_off stays per store.
create or replace function public.ensure_brand_template(
  p_brand_id uuid,
  p_actor jsonb default null,
  p_request_id text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_brand record;
  v_source record;
  v_template uuid;
  v_slug text;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select id, name, slug, description, template_store_id into v_brand
    from public.brands where id = p_brand_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_brand.template_store_id is not null then
    return v_brand.template_store_id;
  end if;

  select * into v_source from public.stores
   where brand_id = p_brand_id and not is_template
   order by created_at, id limit 1;

  -- A store may already hold `<brand>-template` (slugs are free text): then a suffix from the brand id keeps it unique.
  v_slug := left(v_brand.slug, 51) || '-template';
  if exists (select 1 from public.stores where slug = v_slug) then
    v_slug := left(v_brand.slug, 42) || '-template-' || left(md5(p_brand_id::text), 8);
  end if;

  if v_source.id is null then
    -- A brand with no store yet: an empty template on the column defaults.
    insert into public.stores (brand_id, name, slug, tagline, description, status, is_template)
    values (p_brand_id, v_brand.name, v_slug, '', v_brand.description, 'DRAFT', true)
    returning id into v_template;
  else
    insert into public.stores (
      brand_id, name, slug, tagline, description, image_url, timezone, prep_time_min_minutes, prep_time_max_minutes,
      max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close,
      eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders, eta_queue_minutes, eta_buffer_minutes,
      eta_max_minutes, prep_group_minutes, acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes,
      pickup_window_minutes, status, is_template
    )
    values (
      p_brand_id, v_brand.name, v_slug, v_source.tagline, v_source.description, v_source.image_url, v_source.timezone,
      v_source.prep_time_min_minutes, v_source.prep_time_max_minutes, v_source.max_quantity_per_item,
      v_source.low_stock_threshold, v_source.staff_order_list_limit, v_source.last_order_minutes_before_close,
      v_source.eta_base_minutes, v_source.eta_extra_item_minutes, v_source.eta_parallel_orders,
      v_source.eta_queue_minutes, v_source.eta_buffer_minutes, v_source.eta_max_minutes, v_source.prep_group_minutes,
      v_source.acceptance_mode, v_source.acceptance_timeout_seconds, v_source.sla_buffer_minutes,
      v_source.pickup_window_minutes, 'DRAFT', true
    )
    returning id into v_template;
  end if;

  if v_source.id is not null then
    -- The branch's rows first, in id order, as place_order and a cancel take them (see update_order_status above).
    perform 1
      from public.menu_items
     where store_id = v_source.id and archived_at is null
     order by id
       for no key update;
    -- One statement: the CTE is materialized, so each source row keeps the one new id it was given.
    with src as (
      select m.*, gen_random_uuid() as new_id from public.menu_items m
       where m.store_id = v_source.id and m.archived_at is null
    ), ins as (
      insert into public.menu_items (
        id, store_id, category, name, description, price_paise, image_url, image_variants, diet, is_available,
        is_popular, sort_order, stock_quantity, prep_offset_minutes
      )
      select new_id, v_template, category, name, description, price_paise, image_url, image_variants, diet, true,
             is_popular, sort_order, null, prep_offset_minutes
        from src
      returning id
    )
    update public.menu_items m set template_item_id = src.new_id from src where m.id = src.id;

  end if;

  update public.brands set template_store_id = v_template where id = p_brand_id;
  perform public.emit_event(
    'store.created', 'store', v_template, v_template,
    jsonb_build_object('brandId', p_brand_id, 'isTemplate', true), p_actor, p_request_id
  );
  return v_template;
end;
$$;

-- From 20261216131356_prep_group_minutes.sql; new: a branch starts with its template's acceptance and deadline settings.
create or replace function public.create_store_from_template(
  p_brand_id uuid,
  p_name text,
  p_slug text,
  p_area text default null,
  p_address_line text default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_template_id uuid;
  v_template record;
  v_store uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  v_template_id := public.ensure_brand_template(p_brand_id, p_actor, p_request_id);
  select * into v_template from public.stores where id = v_template_id;

  insert into public.stores (
    brand_id, name, slug, area, address_line, tagline, description, image_url, timezone, prep_time_min_minutes,
    prep_time_max_minutes, max_quantity_per_item, low_stock_threshold, staff_order_list_limit,
    last_order_minutes_before_close, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders, eta_queue_minutes,
    eta_buffer_minutes, eta_max_minutes, prep_group_minutes, acceptance_mode, acceptance_timeout_seconds,
    sla_buffer_minutes, pickup_window_minutes, status
  )
  values (
    p_brand_id, p_name, p_slug, p_area, p_address_line, v_template.tagline, v_template.description,
    v_template.image_url, v_template.timezone, v_template.prep_time_min_minutes, v_template.prep_time_max_minutes,
    v_template.max_quantity_per_item, v_template.low_stock_threshold, v_template.staff_order_list_limit,
    v_template.last_order_minutes_before_close, v_template.eta_base_minutes, v_template.eta_extra_item_minutes,
    v_template.eta_parallel_orders, v_template.eta_queue_minutes, v_template.eta_buffer_minutes,
    v_template.eta_max_minutes, v_template.prep_group_minutes, v_template.acceptance_mode,
    v_template.acceptance_timeout_seconds, v_template.sla_buffer_minutes, v_template.pickup_window_minutes, 'DRAFT'
  )
  returning id into v_store;

  insert into public.menu_items (
    store_id, category, name, description, price_paise, image_url, image_variants, diet, is_available, is_popular,
    sort_order, stock_quantity, template_item_id, prep_offset_minutes
  )
  select v_store, category, name, description, price_paise, image_url, image_variants, diet, is_available, is_popular,
         sort_order, stock_quantity, id, prep_offset_minutes
    from public.menu_items
   where store_id = v_template.id and archived_at is null;

  perform public.copy_template_modifiers(array(select id from public.menu_items where store_id = v_store), false);

  perform public.emit_event(
    'store.created', 'store', v_store, v_store,
    jsonb_build_object('brandId', p_brand_id, 'templateStoreId', v_template.id), p_actor, p_request_id
  );

  -- Through the writer, so the copy is audited and announced like any save; a template with none leaves the default.
  perform public.set_cancellation_policy(v_store, p.template, p.rules, p.summary, p_actor, p_request_id)
     from public.cancellation_policies p
    where p.store_id = v_template.id and p.is_active;
  return v_store;
end;
$$;
