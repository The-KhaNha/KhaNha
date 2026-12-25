-- The cutoff, the pickup reminder and the batch (P7-B PR 13, P7-B.5; docs/JOBS.md "Pre-orders"): a run closes at its
-- cutoff and the store is told how many to make; its customers are reminded before the pickup; staff move the whole run
-- PREPARING or READY at once, through the transition every single order takes.

alter table public.site_settings
  add column pickup_reminder_minutes integer not null default 30 check (pickup_reminder_minutes between 5 and 240);

-- The two sweeps' scans: only the runs each may still act on.
create index order_window_runs_to_close_idx on public.order_window_runs (cutoff_at) where closed_at is null;
create index order_window_runs_to_remind_idx on public.order_window_runs (pickup_from)
  where reminded_at is null and not skipped;

-- A run moved (change_order_window_run, or its window's save) while no order holds a place in it is swept again at its
-- new times. One with orders stays swept: they keep the times they copied.
create function public.rearm_order_window_run()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.orders
     where window_run_id = new.id and status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
  ) then
    new.closed_at := null;
    new.reminded_at := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.rearm_order_window_run() from public, anon, authenticated;

create trigger order_window_runs_rearm
  before update of cutoff_at, pickup_from, pickup_until on public.order_window_runs
  for each row
  when ((old.cutoff_at, old.pickup_from, old.pickup_until)
        is distinct from (new.cutoff_at, new.pickup_from, new.pickup_until))
  execute function public.rearm_order_window_run();

-- Closes up to p_limit runs whose cutoff has passed at p_now, oldest first (closed_at, once). A run with orders emits
-- order_window.closed for its store, with what it takes to make; a skipped run, or one nobody ordered from, closes
-- quietly. Returns how many it closed. A run another transaction holds is left for the next tick.
create function public.close_order_window_runs(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_run record;
  v_orders integer;
  v_count integer := 0;
begin
  perform set_config('app.actor', '{"type": "SCHEDULER"}', true);
  perform set_config('app.request_id', '', true);
  for v_run in
    select r.id, r.store_id, r.window_id, r.skipped, r.pickup_from, w.name
      from public.order_window_runs r
      join public.order_windows w on w.id = r.window_id
     where r.closed_at is null and r.cutoff_at <= p_now
       -- A checkout started before the cutoff may still be paying (its hold outlives the cutoff): wait for it, so the
       -- store's count includes it. Even past its hold, until expire_holds abandons it: confirm_payment still takes a
       -- PENDING_PAYMENT order as it stands, and only an ABANDONED one is refused after the cutoff.
       and not exists (
         select 1 from public.orders o
          where o.window_run_id = r.id and o.status = 'PENDING_PAYMENT'
       )
     order by r.cutoff_at
     limit p_limit
       for update of r skip locked
  loop
    -- Again, now the run is locked: the scan's snapshot predates the lock, and a checkout that committed meanwhile is
    -- still paying. The next sweep closes the run once it is settled.
    continue when exists (
      select 1 from public.orders o
       where o.window_run_id = v_run.id and o.status = 'PENDING_PAYMENT'
    );
    update public.order_window_runs set closed_at = p_now where id = v_run.id;
    select count(*) into v_orders
      from public.orders
     where window_run_id = v_run.id and status in ('PLACED', 'PREPARING', 'READY');
    if not v_run.skipped and v_orders > 0 then
      perform public.emit_event(
        'order_window.closed', 'order_window_run', v_run.id, v_run.store_id,
        jsonb_build_object('windowId', v_run.window_id, 'name', v_run.name, 'orders', v_orders,
                           'pickupFrom', v_run.pickup_from),
        '{"type": "SCHEDULER"}'::jsonb, null
      );
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.close_order_window_runs(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.close_order_window_runs(timestamptz, integer) to service_role;

-- Reminds the customers of up to p_limit runs whose pickup starts within pickup_reminder_minutes of p_now (and has not
-- ended), once per run (reminded_at): one order.pickup_soon per order still to be collected. Returns how many runs. An
-- order paid after that is reminded by confirm_payment.
create function public.remind_order_window_pickups(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_run record;
  v_order record;
  v_count integer := 0;
begin
  perform set_config('app.actor', '{"type": "SCHEDULER"}', true);
  perform set_config('app.request_id', '', true);
  for v_run in
    select r.id
      from public.order_window_runs r
     where r.reminded_at is null and not r.skipped
       and r.pickup_from - make_interval(mins => (select pickup_reminder_minutes from public.site_settings)) <= p_now
       and r.pickup_until > p_now
     order by r.pickup_from
     limit p_limit
       for update of r skip locked
  loop
    update public.order_window_runs set reminded_at = p_now where id = v_run.id;
    for v_order in
      select id, order_number, store_id, status
        from public.orders
       where window_run_id = v_run.id and status in ('PLACED', 'PREPARING', 'READY')
       order by id
    loop
      perform public.emit_event(
        'order.pickup_soon', 'order', v_order.id, v_order.store_id,
        jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status, 'windowRunId', v_run.id),
        '{"type": "SCHEDULER"}'::jsonb, null
      );
    end loop;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.remind_order_window_pickups(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.remind_order_window_pickups(timestamptz, integer) to service_role;

-- "Start batch" / "Batch ready": every order of one of this store's runs moved to p_next_status (PREPARING or READY)
-- through update_order_status, the function the single-order route uses, in one transaction: one event per order that
-- moved, none for one already there, and an order that cannot go there (cancelled, collected) is left as it is. Orders
-- are locked in id order, as a second batch or a single move of one of them takes them. Only once the run's cutoff has
-- passed (INVALID_STATUS_TRANSITION before: orders may still arrive). Returns how many moved.
create function public.transition_run_orders(
  p_store_id uuid,
  p_run_id uuid,
  p_next_status public.order_status,
  p_actor jsonb default null,
  p_request_id text default null
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_cutoff timestamptz;
  v_from public.order_status[];
  v_order_id uuid;
  v_count integer := 0;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  v_from := case p_next_status
    when 'PREPARING' then array['PLACED']::public.order_status[]
    -- The order machine's staff moves (domain/orderMachine.ts): READY only from PREPARING, so "Start batch" comes first.
    when 'READY' then array['PREPARING']::public.order_status[]
  end;
  if v_from is null then
    raise exception 'transition_run_orders: % is not a batch move', p_next_status;
  end if;

  select cutoff_at into v_cutoff from public.order_window_runs where id = p_run_id and store_id = p_store_id;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if now() < v_cutoff then
    raise exception using message = 'INVALID_STATUS_TRANSITION';
  end if;

  for v_order_id in
    select id from public.orders
     where window_run_id = p_run_id and store_id = p_store_id and status = any (v_from)
     order by id
       for update
  loop
    if public.update_order_status(v_order_id, p_next_status, v_from, p_actor, p_request_id) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.transition_run_orders(uuid, uuid, public.order_status, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.transition_run_orders(uuid, uuid, public.order_status, jsonb, text) to service_role;

insert into public.event_subscriptions (event_type, queue_name) values ('order_window.closed', 'q_notifications');

-- Jobs of their own (20261221160000_order_deadlines.sql): each waits for a worker that has the notice it emits, so a
-- rollback to an older worker loses no push; nothing is lost by waiting, the next tick takes it.
select cron.schedule(
  'order-window-close', '* * * * *',
  $$select public.close_order_window_runs(now()) where public.processes_handle(array['worker:order_window.closed'])$$
);
select cron.schedule(
  'order-window-remind', '* * * * *',
  $$select public.remind_order_window_pickups(now()) where public.processes_handle(array['worker:order.pickup_soon'])$$
);

-- update_order_status re-created: a pre-order still PLACED may only be cancelled or rejected before its run's cutoff
-- (PREORDER_BEFORE_CUTOFF). A single move days early would cook it before the batch; the board hides the buttons too.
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
  select status, order_number, store_id, window_run_id into v_current from public.orders where id = p_order_id for update;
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

  -- A pre-order is cooked as its run's batch: it may only be turned down or cancelled before the cutoff, while orders
  -- may still arrive (P7-B.5). The batch (transition_run_orders) moves it after the cutoff, through this function.
  if v_current.status = 'PLACED' and v_current.window_run_id is not null
     and p_next_status not in ('CANCELLED', 'REJECTED')
     and now() < (select cutoff_at from public.order_window_runs where id = v_current.window_run_id) then
    raise exception using
      message = 'PREORDER_BEFORE_CUTOFF',
      detail = jsonb_build_object('orderNumber', v_current.order_number)::text;
  end if;

  update public.orders set status = p_next_status where id = p_order_id;

  -- READY starts the counter's clock: the store's pickup window from now (expire_pickup_windows ends it). Here, not in
  -- a function of its own, so every path to READY (the API deployed before this one too) sets it. A pre-order made
  -- ready before its pickup keeps until its window ends (greatest skips the null of an ordinary order).
  if p_next_status = 'READY' then
    update public.orders o
       set ready_at = now(),
           pickup_deadline = greatest(now() + make_interval(mins => s.pickup_window_minutes), o.pickup_until)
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

-- The run reads the API makes, summed here (perf-auditor, P7-B G5): one row per run or item, so neither a URL listing
-- every run id (PostgREST answered 414 at about 200) nor the 1000-row cap on raw rows can cut them short.

-- The places each of a store's runs has taken: its orders that still hold one (as create_checkout counts them) and their
-- units per item ({menu_item_id: units}). Only runs with such orders have a row. The public menu's "N left".
create function public.run_places_taken(p_store_id uuid, p_run_ids uuid[])
returns table (run_id uuid, orders integer, units jsonb)
language sql
stable
set search_path = ''
as $$
  select o.window_run_id,
         count(*)::integer,
         coalesce((
           select jsonb_object_agg(u.menu_item_id, u.quantity)
             from (
               select oi.menu_item_id, sum(oi.quantity)::integer as quantity
                 from public.order_items oi
                 join public.orders held on held.id = oi.order_id
                where held.window_run_id = o.window_run_id
                  and held.status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
                group by oi.menu_item_id
             ) u
         ), '{}'::jsonb)
    from public.orders o
   where o.store_id = p_store_id
     and o.window_run_id = any (p_run_ids)
     and o.status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
   group by o.window_run_id;
$$;

revoke execute on function public.run_places_taken(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.run_places_taken(uuid, uuid[]) to service_role;

-- How many of each status a store's runs hold: the board's Pre-orders lane counts the cooked ones.
create function public.run_status_counts(p_store_id uuid, p_run_ids uuid[])
returns table (run_id uuid, status public.order_status, orders integer)
language sql
stable
set search_path = ''
as $$
  select window_run_id, status, count(*)::integer
    from public.orders
   where store_id = p_store_id and window_run_id = any (p_run_ids)
   group by window_run_id, status;
$$;

revoke execute on function public.run_status_counts(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.run_status_counts(uuid, uuid[]) to service_role;

-- What the kitchen cooks for a run: per item over its orders in p_statuses (the API's cooked ones), the units, each
-- option's units ([{group, name, quantity}]: the same name in two groups is two totals) and the lines' notes.
create function public.run_prep_list(p_store_id uuid, p_run_id uuid, p_statuses public.order_status[])
returns table (menu_item_id uuid, name text, quantity integer, options jsonb, notes text[])
language sql
stable
set search_path = ''
as $$
  with lines as (
    select oi.id, oi.menu_item_id, oi.name, oi.quantity, oi.note
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where o.store_id = p_store_id and o.window_run_id = p_run_id and o.status = any (p_statuses)
  ),
  options as (
    select l.menu_item_id, m.group_name, m.option_name, sum(l.quantity)::integer as quantity
      from lines l
      join public.order_item_modifiers m on m.order_item_id = l.id
     group by l.menu_item_id, m.group_name, m.option_name
  )
  select l.menu_item_id,
         min(l.name),
         sum(l.quantity)::integer,
         coalesce((
           select jsonb_agg(jsonb_build_object('group', op.group_name, 'name', op.option_name, 'quantity', op.quantity))
             from options op
            where op.menu_item_id = l.menu_item_id
         ), '[]'::jsonb),
         coalesce(array_agg(l.note order by l.id) filter (where l.note is not null), '{}')
    from lines l
   group by l.menu_item_id;
$$;

revoke execute on function public.run_prep_list(uuid, uuid, public.order_status[]) from public, anon, authenticated;
grant execute on function public.run_prep_list(uuid, uuid, public.order_status[]) to service_role;
