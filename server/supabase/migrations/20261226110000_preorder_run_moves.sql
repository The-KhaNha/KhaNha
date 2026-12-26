-- Break-test fixes of 26 December 2026 (closing P7-B), both decided by the user that day.
--
-- change_order_window_run: only a change of pickup is a move. A cutoff-only change (a café closing a sold-out run
-- early) counted as one, so every paid customer could cancel free until pickup, even an order being cooked.
--
-- save_order_window: an unpaid checkout (abandoned, or its hold run out) no longer pins a future run to its old times.
-- The deleted runs' empty case is unchanged; a run that only unpaid checkouts point at follows the window (and their
-- copied pickup times with it), or is skipped when the schedule no longer has its day. Grants are kept (create or
-- replace).

create or replace function public.change_order_window_run(
  p_store_id uuid,
  p_window_id uuid,
  p_run_id uuid,
  p_change jsonb,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_run public.order_window_runs;
  v_tz text;
  v_day date;
  v_new public.order_window_runs;
  v_order record;
  v_moved boolean;
  v_window_minutes integer;
  v_new_day date;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- No key update, not update: it still waits for (and stops) the sweeps, a payment and a cancel, which lock the run
  -- for update or share, but not an order's foreign-key check (for key share). Staff marking one of its orders ready
  -- hold that order and then take that check; for update here, while this waits for their order, deadlocked.
  select r.* into v_run
    from public.order_window_runs r
    join public.order_windows w on w.id = r.window_id and w.deleted_at is null
   where r.id = p_run_id and r.window_id = p_window_id and r.store_id = p_store_id
     for no key update of r;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_run.pickup_until <= p_now then
    raise exception using message = 'INVALID_STATUS_TRANSITION';
  end if;

  v_new := v_run;
  if p_change ? 'skipped' then
    v_new.skipped := (p_change ->> 'skipped')::boolean;
  else
    select timezone into v_tz from public.stores where id = p_store_id;
    v_day := (p_change ->> 'pickupOn')::date;
    v_new.pickup_on := v_day;
    -- Left out, the opening stays as stored (an opens-now one-off's to the second), so an unchanged save is no change.
    if p_change ? 'opensAt' then
      v_new.opens_at := public.order_window_instant(v_day, (p_change ->> 'opensDaysBefore')::integer,
                                                    (p_change ->> 'opensAt')::time, v_tz);
    end if;
    v_new.cutoff_at := public.order_window_instant(v_day, (p_change ->> 'cutoffDaysBefore')::integer,
                                                   (p_change ->> 'cutoffAt')::time, v_tz);
    v_new.pickup_from := public.order_window_instant(v_day, 0, (p_change ->> 'pickupFrom')::time, v_tz);
    v_new.pickup_until := public.order_window_instant(v_day, 0, (p_change ->> 'pickupUntil')::time, v_tz);
    if not (v_new.opens_at < v_new.cutoff_at and v_new.cutoff_at <= v_new.pickup_from
            and v_new.pickup_from < v_new.pickup_until and v_new.pickup_until > p_now) then
      raise exception using message = 'VALIDATION_ERROR';
    end if;
    if v_day <> v_run.pickup_on and exists (
      select 1 from public.order_window_runs where window_id = p_window_id and pickup_on = v_day
    ) then
      raise exception using message = 'ORDER_WINDOW_RUN_EXISTS';
    end if;
  end if;

  if (v_new.pickup_on, v_new.opens_at, v_new.cutoff_at, v_new.pickup_from, v_new.pickup_until, v_new.skipped)
     = (v_run.pickup_on, v_run.opens_at, v_run.cutoff_at, v_run.pickup_from, v_run.pickup_until, v_run.skipped) then
    return false;
  end if;

  -- Skipping a run that has orders cancels each as the store, 100% (P7-B PR 14b). Not once one is ready: the café
  -- made it, and hands it over (the user, 24 December 2026).
  if v_new.skipped and not v_run.skipped then
    -- Its live orders first, then the stock they hold, each in id order: the run's lock does not stop staff marking one
    -- ready meanwhile (this waits for it, and the check below sees it), and the cancels below then take no stock lock
    -- out of order against another transaction's (return_order_stock locks the same rows, already held here).
    perform 1 from public.orders
     where window_run_id = p_run_id and status in ('PLACED', 'PREPARING', 'READY')
     order by id
       for update;
    perform 1 from public.menu_items
     where id in (select i.menu_item_id
                    from public.order_items i
                    join public.orders o on o.id = i.order_id
                   where o.window_run_id = p_run_id and o.status in ('PLACED', 'PREPARING') and i.reserved_quantity > 0)
       and stock_quantity is not null
     order by id
       for no key update;
    if exists (select 1 from public.orders where window_run_id = p_run_id and status = 'READY') then
      raise exception using message = 'ORDER_WINDOW_RUN_READY';
    end if;
  end if;

  -- Moving a run's pickup when it has paid orders: each customer may cancel free until the new pickup starts, even
  -- after the cutoff (they never agreed to the new time; the user, 24 December 2026). The cutoff alone is no move: it
  -- changes when ordering ends, and the free cancel ends with it (the user, 26 December 2026). Counting it as one let a
  -- café closing a sold-out run early hand every customer a free cancel of an order already being cooked.
  v_moved := (v_new.pickup_from, v_new.pickup_until) is distinct from (v_run.pickup_from, v_run.pickup_until);
  -- A checkout still paying counts: it pays for the moved time it never saw.
  if v_moved and exists (
    select 1 from public.orders
     where window_run_id = p_run_id and status in ('PENDING_PAYMENT', 'PLACED', 'PREPARING', 'READY')
  ) then
    v_new.cancel_until := v_new.pickup_from;
  end if;

  update public.order_window_runs
     set pickup_on = v_new.pickup_on, opens_at = v_new.opens_at, cutoff_at = v_new.cutoff_at,
         pickup_from = v_new.pickup_from, pickup_until = v_new.pickup_until, skipped = v_new.skipped,
         cancel_until = v_new.cancel_until, changed_at = p_now
   where id = p_run_id;

  if v_new.skipped and not v_run.skipped then
    for v_order in
      select id from public.orders where window_run_id = p_run_id and status in ('PLACED', 'PREPARING') order by id
    loop
      perform public.cancel_order(v_order.id, null, 'STORE', 100, 'OTHER',
                                  'The café cancelled this pre-order pickup.', p_actor, p_request_id);
    end loop;
  end if;

  if v_moved then
    -- Every order that may still be paid or collected keeps the times it copied at checkout: they follow the run, with
    -- the promise, the SLA deadline (detect_sla_breaches) and a ready order's pickup deadline (expire_pickup_windows).
    -- shortcut: the run's lock is taken before these orders' while confirm_payment takes the run first too, so no
    -- deadlock; a cancel by the store holds the order alone and only waits here.
    select pickup_window_minutes, timezone into v_window_minutes, v_tz from public.stores where id = p_store_id;
    v_new_day := public.business_date(v_new.pickup_from, v_tz);
    for v_order in
      select id, status, order_number, business_date from public.orders
       where window_run_id = p_run_id and status not in ('COLLECTED', 'CANCELLED', 'REJECTED', 'EXPIRED')
       order by id
         for update
    loop
      update public.orders
         set pickup_from = v_new.pickup_from,
             pickup_until = v_new.pickup_until,
             estimated_ready_at = case when status in ('PLACED', 'PREPARING', 'READY') then v_new.pickup_from
                                       else estimated_ready_at end,
             promised_ready_at = case when status in ('PLACED', 'PREPARING', 'READY') then v_new.pickup_from
                                      else promised_ready_at end,
             sla_deadline = case when status in ('PLACED', 'PREPARING', 'READY') then v_new.pickup_until
                                 else sla_deadline end,
             pickup_deadline = case when status = 'READY'
               then greatest(now() + make_interval(mins => v_window_minutes), v_new.pickup_until)
               else pickup_deadline end
       where id = v_order.id;
      if v_order.status in ('PLACED', 'PREPARING', 'READY') then
        -- A token is the pickup day's (confirm_payment): a run moved to another day calls it out with that day's.
        if v_order.business_date is distinct from v_new_day then
          update public.orders
             set business_date = v_new_day, pickup_token = public.next_pickup_token(p_store_id, v_new_day)
           where id = v_order.id;
        end if;
        perform public.emit_event(
          'order.pickup_moved', 'order', v_order.id, p_store_id,
          jsonb_build_object('orderNumber', v_order.order_number, 'pickupFrom', v_new.pickup_from,
                             'cancelUntil', v_new.cancel_until),
          p_actor, p_request_id
        );
      end if;
    end loop;
  end if;

  perform public.emit_event(
    case when v_new.skipped and not v_run.skipped then 'order_window.run_skipped' else 'order_window.run_changed' end,
    'order_window_run', p_run_id, p_store_id, jsonb_build_object('windowId', p_window_id), p_actor, p_request_id
  );
  return true;
end;
$$;

create or replace function public.save_order_window(
  p_store_id uuid,
  p_window_id uuid,
  p_window jsonb,
  p_items jsonb,
  p_max_windows integer default 50,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
-- Writes the items' audit row itself, as set_store_hours does; only service_role may run it (grants below).
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_window_id;
  v_before jsonb;
  v_after jsonb;
  v_weekdays smallint[] := coalesce(
    (select array_agg(d::smallint order by d::smallint) from jsonb_array_elements_text(p_window -> 'repeatWeekdays') d),
    '{}'
  );
  v_allow_modifiers boolean := (p_window ->> 'allowModifiers')::boolean;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- One writer per store at a time: the count below and the runs are decided against what is there. NO KEY UPDATE, not
  -- UPDATE: a run's insert (the nightly fill, holding this store's window) takes a key-share lock on the store for its
  -- foreign key, and UPDATE would block it while this save waits on that window: a deadlock.
  perform 1 from public.stores where id = p_store_id for no key update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_id is null then
    if (select count(*) from public.order_windows where store_id = p_store_id and deleted_at is null) >= p_max_windows then
      raise exception using message = 'ORDER_WINDOW_LIMIT';
    end if;
    insert into public.order_windows (
      store_id, name, repeat_weekdays, once_on, opens_days_before, opens_at, cutoff_days_before, cutoff_at,
      pickup_from, pickup_until, max_orders, allow_modifiers, allow_notes
    )
    values (
      p_store_id, p_window ->> 'name', v_weekdays, (p_window ->> 'onceOn')::date,
      (p_window ->> 'opensDaysBefore')::smallint, (p_window ->> 'opensAt')::time,
      (p_window ->> 'cutoffDaysBefore')::smallint, (p_window ->> 'cutoffAt')::time,
      (p_window ->> 'pickupFrom')::time, (p_window ->> 'pickupUntil')::time, (p_window ->> 'maxOrders')::integer,
      v_allow_modifiers, (p_window ->> 'allowNotes')::boolean
    )
    returning id into v_id;
  else
    v_before := public.order_window_snapshot(v_id);
    update public.order_windows
       set name = p_window ->> 'name', repeat_weekdays = v_weekdays, once_on = (p_window ->> 'onceOn')::date,
           opens_days_before = (p_window ->> 'opensDaysBefore')::smallint, opens_at = (p_window ->> 'opensAt')::time,
           cutoff_days_before = (p_window ->> 'cutoffDaysBefore')::smallint, cutoff_at = (p_window ->> 'cutoffAt')::time,
           pickup_from = (p_window ->> 'pickupFrom')::time, pickup_until = (p_window ->> 'pickupUntil')::time,
           max_orders = (p_window ->> 'maxOrders')::integer, allow_modifiers = v_allow_modifiers,
           allow_notes = (p_window ->> 'allowNotes')::boolean
     where id = v_id and store_id = p_store_id and deleted_at is null;
    if not found then
      raise exception using message = 'NOT_FOUND';
    end if;
  end if;

  create temporary table if not exists pg_temp.window_items (
    menu_item_id uuid primary key, max_qty integer, fixed uuid[]
  ) on commit drop;
  truncate pg_temp.window_items;
  insert into pg_temp.window_items
  select (i ->> 'menuItemId')::uuid, (i ->> 'maxQty')::integer,
         case when v_allow_modifiers then '{}'::uuid[]
              else coalesce((select array_agg(o::uuid order by o) from jsonb_array_elements_text(i -> 'fixedOptionIds') o),
                            '{}') end
    from jsonb_array_elements(p_items) i;

  if exists (
    select 1 from pg_temp.window_items t
     where not exists (select 1 from public.menu_items m
                        where m.id = t.menu_item_id and m.store_id = p_store_id and m.archived_at is null)
  ) then
    raise exception using message = 'ITEM_NOT_FOUND';
  end if;
  if exists (
    select 1 from pg_temp.window_items t, unnest(t.fixed) f(option_id)
     where not exists (
       select 1 from public.modifier_options o
         join public.modifier_groups g on g.id = o.group_id and g.archived_at is null
         join public.menu_item_modifier_groups l on l.group_id = g.id and l.menu_item_id = t.menu_item_id
        where o.id = f.option_id and o.archived_at is null)
  ) then
    raise exception using message = 'MODIFIER_NOT_FOUND';
  end if;
  -- Options off: the batch is cooked to one recipe, so every group's fixed choice must be one a customer could make.
  if not v_allow_modifiers and exists (
    select 1 from pg_temp.window_items t
      join public.menu_item_modifier_groups l on l.menu_item_id = t.menu_item_id
      join public.modifier_groups g on g.id = l.group_id and g.archived_at is null
     where (select count(*) from public.modifier_options o where o.group_id = g.id and o.id = any (t.fixed))
           not between g.min_select and g.max_select
  ) then
    raise exception using message = 'MODIFIER_CHOICE_REQUIRED';
  end if;

  delete from public.order_window_items i
   where i.window_id = v_id and not exists (select 1 from pg_temp.window_items t where t.menu_item_id = i.menu_item_id);
  insert into public.order_window_items (window_id, menu_item_id, max_qty, fixed_modifier_option_ids)
  select v_id, menu_item_id, max_qty, fixed from pg_temp.window_items
  on conflict (window_id, menu_item_id) do update
    set max_qty = excluded.max_qty, fixed_modifier_option_ids = excluded.fixed_modifier_option_ids;

  v_after := public.order_window_snapshot(v_id);
  if v_before is not null and v_before = v_after then
    return v_id;
  end if;

  -- The window's own columns are audited by its trigger; its items live in another table, so their change is
  -- written here, in the same transaction (as set_store_hours does).
  if coalesce(v_before -> 'items', '[]'::jsonb) is distinct from v_after -> 'items' then
    insert into public.audit_log (
      actor_type, actor_id, actor_role, store_id, action, entity_type, entity_id, changes, request_id
    )
    values (
      coalesce(p_actor ->> 'type', 'SYSTEM')::public.actor_type,
      (p_actor ->> 'id')::uuid,
      coalesce(p_actor ->> 'storeRole', p_actor ->> 'role'),
      p_store_id,
      'order_window.changed',
      'order_window',
      v_id::text,
      jsonb_build_object('items', jsonb_build_array(v_before -> 'items', v_after -> 'items')),
      nullif(p_request_id, '')
    );
  end if;

  -- Runs in place, so a run keeps its id (a customer's cart names it) while its times follow the window. A checkout
  -- that was never paid (abandoned, or a hold that ran out) does not hold a run at its old times: one did, silently,
  -- so the menu went on offering a pickup the manager had changed (the break test of 26 December 2026). A paid or
  -- still-paying order does.
  -- The runs this save may change are locked first, in a statement of their own, as confirm_payment locks a run before
  -- its order: a payment confirming on one has then committed, and each statement below reads its order as paid.
  perform 1 from public.order_window_runs r
   where r.window_id = v_id and r.cutoff_at > p_now and r.changed_at is null
   order by r.id
     for no key update;
  delete from public.order_window_runs r
   where r.window_id = v_id and r.cutoff_at > p_now and r.changed_at is null
     and not exists (select 1 from public.orders o where o.window_run_id = r.id)
     and not exists (select 1 from public.order_window_schedule(v_id, p_now) s where s.pickup_on = r.occurrence_on);
  -- One no longer in the schedule that only such checkouts point at cannot be deleted (their key): it is skipped, so it
  -- sells nothing, and a late payment on one of them is refunded (confirm_payment). Its changed_at stays null (a
  -- manager's skip sets it), so the day coming back clears the skip below.
  update public.order_window_runs r
     set skipped = true
   where r.window_id = v_id and r.cutoff_at > p_now and r.changed_at is null and not r.skipped
     and not exists (select 1 from public.orders o
                      where o.window_run_id = r.id and o.status <> 'ABANDONED'
                        and not (o.status = 'PENDING_PAYMENT' and o.hold_expires_at <= p_now))
     and not exists (select 1 from public.order_window_schedule(v_id, p_now) s where s.pickup_on = r.occurrence_on);
  -- Such a checkout may still be paid late, onto its run while it takes orders (confirm_payment): its copied times
  -- follow the run, as change_order_window_run moves them. The run's lock comes before its orders', as there. One still
  -- PENDING_PAYMENT is placed as it stands, even past the cutoff (confirm_payment), so, as there, it may cancel free
  -- until the new pickup: it pays for a time it never saw. A cutoff alone is no move (the user, 26 Dec): no free cancel.
  with moved as (
    update public.order_window_runs r
       set opens_at = s.opens_at, cutoff_at = s.cutoff_at, pickup_from = s.pickup_from, pickup_until = s.pickup_until,
           skipped = false,
           cancel_until = case when exists (select 1 from public.orders o
                                             where o.window_run_id = r.id and o.status = 'PENDING_PAYMENT')
                                    and (r.pickup_from, r.pickup_until) is distinct from (s.pickup_from, s.pickup_until)
                               then s.pickup_from else r.cancel_until end
      from public.order_window_schedule(v_id, p_now) s
     where r.window_id = v_id and r.occurrence_on = s.pickup_on and r.cutoff_at > p_now and r.changed_at is null
       and not exists (select 1 from public.orders o
                      where o.window_run_id = r.id and o.status <> 'ABANDONED'
                        and not (o.status = 'PENDING_PAYMENT' and o.hold_expires_at <= p_now))
       and (r.skipped or (r.opens_at, r.cutoff_at, r.pickup_from, r.pickup_until)
                          is distinct from (s.opens_at, s.cutoff_at, s.pickup_from, s.pickup_until))
    returning r.id, r.pickup_from, r.pickup_until
  )
  update public.orders o
     set pickup_from = m.pickup_from, pickup_until = m.pickup_until
    from moved m
   where o.window_run_id = m.id and o.status in ('ABANDONED', 'PENDING_PAYMENT');
  perform public.fill_order_window_runs(p_now, v_id);

  perform public.emit_event('order_window.saved', 'order_window', v_id, p_store_id, '{}'::jsonb, p_actor, p_request_id);
  return v_id;
end;
$$;
