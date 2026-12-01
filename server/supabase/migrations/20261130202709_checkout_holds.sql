-- Holds (P5 PR 05, P5.2; docs/PAYMENTS.md "Holds"). A checkout takes its stock at once and keeps it for
-- hold_ttl_seconds while the customer pays: the order is PENDING_PAYMENT until then. A hold that runs out, or a
-- checkout let go, is ABANDONED and its stock goes back. place_order keeps working on top of create_checkout until the
-- old order route retires (PR 13).

alter table public.orders
  add column hold_expires_at timestamptz,
  add column cancellation_policy_id uuid references public.cancellation_policies (id),
  -- The policy as the customer was shown it at checkout (the site's maximum fee applied), which every cancellation is
  -- judged by. Null on orders from before P5 and from the old route, which asked for no consent.
  add column policy_snapshot jsonb check (policy_snapshot is null or jsonb_typeof(policy_snapshot) = 'object'),
  add constraint orders_pending_payment_has_hold check (status <> 'PENDING_PAYMENT' or hold_expires_at is not null);
create index orders_cancellation_policy_id_idx on public.orders (cancellation_policy_id);
-- expire_holds' scan: only the open holds.
create index orders_hold_expires_at_idx on public.orders (hold_expires_at) where status = 'PENDING_PAYMENT';

alter table public.site_settings
  add column hold_ttl_seconds integer not null default 600 check (hold_ttl_seconds between 120 and 1800);

-- place_order's body (20261113195325_modifier_orders.sql), moved, with these changes: the order is PENDING_PAYMENT and
-- held for p_hold_seconds; the store's active cancellation policy must be p_policy_version (else POLICY_CHANGED), and
-- p_policy_snapshot is stored with it; there is no payment status, an unpaid order is PENDING; each tracked item is
-- locked before its stock is taken (the loop says why). Pricing, modifiers, the open and pause checks and the
-- idempotency lock are unchanged. A null p_policy_version skips the policy check: only place_order passes it.
create function public.create_checkout(
  p_user_id uuid,
  p_store_id uuid,
  p_customer_name text,
  p_lines jsonb,
  p_hold_seconds integer,
  p_policy_version integer,
  p_policy_snapshot jsonb,
  p_customer_phone text default null,
  p_note text default null,
  p_idempotency_key uuid default null,
  p_actor jsonb default null,
  p_request_id text default null,
  p_modifiers_enabled boolean default false
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_order_number integer;
  v_line record;
  v_left integer;
  v_available boolean;
  v_priced jsonb;
  v_total_paise bigint;
  v_changed record;
  v_store record;
  v_policy record;
  -- Lines whose stock this order took, by line number: decided in the stock loop, where tracked rows are locked.
  -- Reading stock_quantity again later would count an item tracked between the two reads as reserved, and so would
  -- keying by item when two lines name the same one (the same item with different options, P3.2).
  v_reserved bigint[] := '{}';
  -- Units this order has taken so far, by item: a refused later line of the same item reports the item's real stock,
  -- not what the earlier lines left (all of it rolls back).
  v_taken jsonb := '{}';
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- Mistakes of the caller, not of the customer: a plain exception, a 500.
  if p_hold_seconds is null or p_hold_seconds <= 0 then
    raise exception 'create_checkout: p_hold_seconds must be positive';
  end if;
  if p_policy_version is not null
     and (p_policy_snapshot is null or (p_policy_snapshot ->> 'version')::integer is distinct from p_policy_version) then
    raise exception 'create_checkout: p_policy_snapshot must be the policy of p_policy_version';
  end if;

  if p_idempotency_key is not null then
    -- Two requests with the same key at the same time queue here; the second then finds the first's committed row.
    -- The unique index is the backstop if this lock is ever bypassed. A replay emits nothing: the order was placed once.
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_idempotency_key::text, 0));
    select id into v_order_id
      from public.orders
     where user_id = p_user_id and idempotency_key = p_idempotency_key;
    if found then
      return v_order_id;
    end if;
  end if;

  -- The API refused a closed, paused or suspended store before charging, but any of them can change in between. Read
  -- under a share lock, so a pause, a close or a suspension waits for this order (placed while the store took orders)
  -- or this order sees it. A store that stopped trading answers as an unknown one; a pause names when it ends.
  select status, is_open, accepting_orders, paused_until
    into v_store
    from public.stores where id = p_store_id for share;
  if not found or v_store.status <> 'ACTIVE' then
    raise exception using message = 'NOT_FOUND';
  end if;
  if not v_store.accepting_orders and (v_store.paused_until is null or v_store.paused_until > now()) then
    raise exception using
      message = 'STORE_PAUSED',
      detail = jsonb_build_object('storeId', p_store_id, 'pausedUntil', v_store.paused_until)::text;
  end if;
  if not v_store.is_open then
    raise exception using message = 'STORE_CLOSED', detail = jsonb_build_object('storeId', p_store_id)::text;
  end if;

  -- The share lock above also waits for set_cancellation_policy (it locks the store row first), so the version read
  -- here is the one in force when this order commits. A store with no row is on the default, version 0.
  select id, version into v_policy
    from public.cancellation_policies where store_id = p_store_id and is_active;
  if p_policy_version is not null and coalesce(v_policy.version, 0) <> p_policy_version then
    raise exception using
      message = 'POLICY_CHANGED',
      detail = jsonb_build_object('storeId', p_store_id, 'version', coalesce(v_policy.version, 0))::text;
  end if;

  for v_line in
    select *
      from rows from (
        jsonb_to_recordset(p_lines) as (menu_item_id uuid, name text, quantity integer)
      ) with ordinality as l(menu_item_id, name, quantity, line_number)
     order by menu_item_id
  loop
    -- New: the row is locked first, so a checkout waits for a transaction giving this item's stock back (an abandon,
    -- an expired hold, a cancel) and counts what it returned. The conditional update alone judges the row as it was
    -- before that commit, and would refuse the unit coming back. Untracked items are not locked: nothing to count.
    perform 1
      from public.menu_items
     where id = v_line.menu_item_id and store_id = p_store_id and stock_quantity is not null
       for no key update;
    update public.menu_items
       set stock_quantity = stock_quantity - v_line.quantity
     where id = v_line.menu_item_id
       and store_id = p_store_id
       and stock_quantity >= v_line.quantity;

    if found then
      v_reserved := v_reserved || v_line.line_number;
      v_taken := v_taken || jsonb_build_object(
        v_line.menu_item_id::text,
        coalesce((v_taken ->> v_line.menu_item_id::text)::integer, 0) + v_line.quantity
      );
    else
      select stock_quantity, is_available into v_left, v_available
        from public.menu_items
       where id = v_line.menu_item_id and store_id = p_store_id;
      -- Switched off is reported before too little stock, the same order as the API's checks.
      if found and not v_available then
        raise exception using
          message = 'ITEM_UNAVAILABLE',
          detail = jsonb_build_object('menuItemId', v_line.menu_item_id, 'name', v_line.name, 'available', 0)::text;
      end if;
      -- Found with a null stock: the item is not stock-tracked, so there is nothing to reserve.
      if not found or v_left is not null then
        raise exception using
          message = 'INSUFFICIENT_STOCK',
          detail = jsonb_build_object(
            'menuItemId', v_line.menu_item_id, 'name', v_line.name,
            'available', coalesce(v_left, 0) + coalesce((v_taken ->> v_line.menu_item_id::text)::integer, 0)
          )::text;
      end if;
    end if;
  end loop;

  -- One read of menu_items for every line: the total and the lines are priced from the same row versions, even if a
  -- price changes while this order is placed (items without a stock count were not locked by the loop above). The loop
  -- raised for any item that does not exist, so the join keeps every line. The name, photo and category come from the
  -- same read; p_lines' name is only for the stock error above.
  select jsonb_agg(jsonb_build_object(
           'line_number', l.line_number,
           'menu_item_id', m.id,
           'name', m.name,
           'quantity', l.quantity,
           'unit_price_paise', (p.priced ->> 'unit')::bigint,
           'base_unit_price_paise', m.price_paise,
           'applied', p.priced -> 'applied',
           'requested', to_jsonb(l.modifier_option_ids),
           'is_available', m.is_available,
           'expected_paise', l.unit_price_paise,
           'image_url', m.image_url,
           'category', m.category,
           'reserved_quantity', case when l.line_number = any (v_reserved) then l.quantity else 0 end
         )),
         sum((p.priced ->> 'unit')::bigint * l.quantity)
    into v_priced, v_total_paise
    from rows from (
      jsonb_to_recordset(p_lines) as (
        menu_item_id uuid, quantity integer, unit_price_paise bigint, modifier_option_ids uuid[]
      )
    ) with ordinality as l(menu_item_id, quantity, unit_price_paise, modifier_option_ids, line_number)
    join public.menu_items m on m.id = l.menu_item_id and m.store_id = p_store_id
    -- The line's price with its modifiers (P3.2), from the same read of the item; raises MODIFIER_REQUIRED or
    -- MODIFIER_INVALID for a line its rules refuse, which rolls the stock above back.
    cross join lateral (
      select public.price_order_line(
        p_store_id, m.id, m.name, m.price_paise, l.modifier_option_ids, p_modifiers_enabled
      ) as priced
    ) p;

  -- An item switched off after the API's check (the same read as the price): nothing is placed and the stock above
  -- rolls back.
  select l.menu_item_id, l.name
    into v_changed
    from jsonb_to_recordset(v_priced) as l(line_number bigint, menu_item_id uuid, name text, is_available boolean)
   where not l.is_available
   order by l.line_number
   limit 1;
  if found then
    raise exception using
      message = 'ITEM_UNAVAILABLE',
      detail = jsonb_build_object('menuItemId', v_changed.menu_item_id, 'name', v_changed.name, 'available', 0)::text;
  end if;

  -- Checked against that same read, so the price compared is the price stored. Raising rolls back the stock above.
  select l.menu_item_id, l.name, l.unit_price_paise
    into v_changed
    from jsonb_to_recordset(v_priced) as l(
      line_number bigint, menu_item_id uuid, name text, unit_price_paise bigint, expected_paise bigint
    )
   where l.expected_paise is distinct from l.unit_price_paise
   order by l.line_number
   limit 1;
  if found then
    raise exception using
      message = 'PRICE_CHANGED',
      detail = jsonb_build_object('menuItemId', v_changed.menu_item_id, 'name', v_changed.name, 'price', v_changed.unit_price_paise / 100)::text;
  end if;

  insert into public.orders (
    user_id, store_id, store_name, customer_name, customer_phone, note, total_paise, payment_status, status,
    estimated_ready_at, idempotency_key, hold_expires_at, cancellation_policy_id, policy_snapshot
  )
  values (
    p_user_id,
    p_store_id,
    (select name from public.stores where id = p_store_id),
    p_customer_name,
    p_customer_phone,
    p_note,
    v_total_paise,
    'PENDING',
    'PENDING_PAYMENT',
    now() + make_interval(mins => (select prep_time_max_minutes from public.stores where id = p_store_id)),
    p_idempotency_key,
    clock_timestamp() + make_interval(secs => p_hold_seconds), -- after the stock locks, so a lock wait does not eat the hold
    case when p_policy_version is not null then v_policy.id end,
    case when p_policy_version is not null then p_policy_snapshot end
  )
  returning id, order_number into v_order_id, v_order_number;

  insert into public.order_items (
    order_id, line_number, menu_item_id, name, unit_price_paise, base_unit_price_paise, quantity, line_total_paise,
    image_url, category, reserved_quantity, requested_modifier_option_ids
  )
  select v_order_id, l.line_number, l.menu_item_id, l.name, l.unit_price_paise, l.base_unit_price_paise, l.quantity,
         l.unit_price_paise * l.quantity, l.image_url, l.category, l.reserved_quantity,
         array(select x from unnest(coalesce(l.requested, '{}')) as x order by x)
  from jsonb_to_recordset(v_priced) as l(
    line_number integer, menu_item_id uuid, name text, quantity integer, unit_price_paise bigint,
    base_unit_price_paise bigint, image_url text, category text, reserved_quantity integer, requested uuid[]
  );

  -- What each line was made with, as it is now: a later rename or delete of an option leaves these as they were.
  insert into public.order_item_modifiers (
    order_item_id, modifier_option_id, group_name, option_name, price_delta_paise, position
  )
  select oi.id, (a.value ->> 'option_id')::uuid, a.value ->> 'group_name', a.value ->> 'option_name',
         (a.value ->> 'price_delta_paise')::bigint, a.n
    from jsonb_to_recordset(v_priced) as l(line_number integer, applied jsonb)
    join public.order_items oi on oi.order_id = v_order_id and oi.line_number = l.line_number
    cross join lateral jsonb_array_elements(l.applied) with ordinality as a(value, n);

  -- Ids and statuses only: an event never carries an amount or personal data.
  perform public.emit_event(
    'order.checkout_started', 'order', v_order_id, p_store_id,
    jsonb_build_object('orderNumber', v_order_number),
    p_actor, p_request_id
  );

  return v_order_id;
end;
$$;

revoke execute on function
  public.create_checkout(uuid, uuid, text, jsonb, integer, integer, jsonb, text, text, uuid, jsonb, text, boolean)
  from public, anon, authenticated;
grant execute on function
  public.create_checkout(uuid, uuid, text, jsonb, integer, integer, jsonb, text, text, uuid, jsonb, text, boolean)
  to service_role;

-- The old route's order, on create_checkout: checked out, then at once PLACED with the payment status the API
-- simulated. One body for stock and prices; the signature is unchanged, so the deployed API keeps calling it.
create or replace function public.place_order(
  p_user_id uuid,
  p_store_id uuid,
  p_customer_name text,
  p_payment_status public.payment_status,
  p_lines jsonb,
  p_customer_phone text default null,
  p_note text default null,
  p_idempotency_key uuid default null,
  p_actor jsonb default null,
  p_request_id text default null,
  p_modifiers_enabled boolean default false
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_order_number integer;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- A replay returns the order as it is, placed once. The same lock create_checkout takes (it is re-entrant), held
  -- from here, so a second request with the key waits until this one has placed the order, not only checked it out.
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_idempotency_key::text, 0));
    select id into v_order_id
      from public.orders
     where user_id = p_user_id and idempotency_key = p_idempotency_key;
    if found then
      return v_order_id;
    end if;
  end if;

  v_order_id := public.create_checkout(
    p_user_id, p_store_id, p_customer_name, p_lines,
    (select hold_ttl_seconds from public.site_settings), null, null,
    p_customer_phone, p_note, p_idempotency_key, p_actor, p_request_id, p_modifiers_enabled
  );

  update public.orders
     set status = 'PLACED', payment_status = p_payment_status, hold_expires_at = null
   where id = v_order_id
  returning order_number into v_order_number;

  perform public.emit_event(
    'order.placed', 'order', v_order_id, p_store_id,
    jsonb_build_object('orderNumber', v_order_number),
    p_actor, p_request_id
  );
  return v_order_id;
end;
$$;

-- Lets a checkout go: a PENDING_PAYMENT order becomes ABANDONED and gives back the stock it took. true when it did;
-- false for an order already abandoned (a repeat: nothing changes, nothing is emitted). With p_release_key the
-- order's idempotency key is cleared, so the customer's retry with the same key starts a new checkout.
create function public.abandon_checkout(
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
  -- PR 06 adds here: with p_release_key, an order with a payment attached keeps its key (return false).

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

revoke execute on function public.abandon_checkout(uuid, text, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.abandon_checkout(uuid, text, jsonb, text, boolean) to service_role;

-- Abandons up to p_limit checkouts whose hold ran out by p_now, oldest first; returns how many. A hold another
-- transaction has locked (a payment confirming it, a second sweep) is skipped and taken by the next run.
create function public.expire_holds(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_orders uuid[];
  v_order_id uuid;
  v_count integer := 0;
begin
  select coalesce(array_agg(id order by hold_expires_at), '{}')
    into v_orders
    from (
      select id, hold_expires_at
        from public.orders
       where status = 'PENDING_PAYMENT' and hold_expires_at <= p_now
       order by hold_expires_at
       limit p_limit
         for update skip locked
    ) as due;

  -- Every item the batch holds, locked in id order before the first abandon. Each abandon locks its own items in id
  -- order, but they stay locked until this sweep commits: without this, a sweep holding a higher id and wanting a lower
  -- one deadlocks with a checkout or a cancel holding the lower and wanting the higher.
  perform 1
    from public.menu_items
   where id in (
           select menu_item_id from public.order_items where order_id = any (v_orders) and reserved_quantity > 0
         )
   order by id
     for no key update;

  foreach v_order_id in array v_orders
  loop
    if public.abandon_checkout(v_order_id, 'HOLD_EXPIRED', '{"type": "SCHEDULER"}'::jsonb, null) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.expire_holds(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.expire_holds(timestamptz, integer) to service_role;

-- Every order deadline the minute's run checks. Holds today; acceptance, the SLA and pickup windows join (PRs 14, 18).
create function public.run_order_deadlines()
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform public.expire_holds(now());
end;
$$;

revoke execute on function public.run_order_deadlines() from public, anon, authenticated;

-- A run every minute writes 1440 rows a day to cron.job_run_details, which pg_cron never trims: keep two days.
create function public.purge_cron_history(p_now timestamptz default now(), p_keep interval default '2 days')
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from cron.job_run_details where end_time < p_now - p_keep returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke execute on function public.purge_cron_history(timestamptz, interval) from public, anon, authenticated;

-- pg_cron runs both as the migration's role. 21:57 UTC is 03:27 IST, after the other nightly purges.
select cron.schedule('order-deadlines', '* * * * *', $$select public.run_order_deadlines()$$);
select cron.schedule('purge-cron-history', '57 21 * * *', $$select public.purge_cron_history()$$);
