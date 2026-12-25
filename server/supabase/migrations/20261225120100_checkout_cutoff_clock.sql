-- create_checkout judges a pre-order's run on the clock it reads after taking the run's lock, not on its transaction's
-- start: two checkouts queue on that lock, and one that waited past the cutoff must be refused (P7-B follow-up).
-- The body is 20261225080000_preorder_checkout.sql's, unchanged but for that condition; create or replace keeps the
-- signature and its grants.

create or replace function public.create_checkout(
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
  p_modifiers_enabled boolean default false,
  p_window_run_id uuid default null,
  p_preorders_on boolean default false,
  p_now timestamptz default now()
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
  v_reserved bigint[] := '{}';
  v_taken jsonb := '{}';
  -- The run, when the cart is a pre-order (null otherwise). Scalars, not a record: a record never assigned cannot be
  -- read, and an ordinary checkout never assigns one.
  v_run_id uuid;
  v_window_id uuid;
  v_window_deleted timestamptz;
  v_run_skipped boolean;
  v_opens_at timestamptz;
  v_cutoff_at timestamptz;
  v_run_closed_at timestamptz;
  v_pickup_from timestamptz;
  v_pickup_until timestamptz;
  v_max_orders integer;
  v_allow_modifiers boolean := true;
  v_allow_notes boolean := true;
  v_full record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  if p_hold_seconds is null or p_hold_seconds <= 0 then
    raise exception 'create_checkout: p_hold_seconds must be positive';
  end if;
  if p_policy_version is not null
     and (p_policy_snapshot is null or (p_policy_snapshot ->> 'version')::integer is distinct from p_policy_version) then
    raise exception 'create_checkout: p_policy_snapshot must be the policy of p_policy_version';
  end if;

  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_idempotency_key::text, 0));
    select id into v_order_id
      from public.orders
     where user_id = p_user_id and idempotency_key = p_idempotency_key;
    if found then
      return v_order_id;
    end if;
  end if;

  select status, is_open, accepting_orders, paused_until, allow_order_notes
    into v_store
    from public.stores where id = p_store_id for share;
  if not found or v_store.status <> 'ACTIVE' then
    raise exception using message = 'NOT_FOUND';
  end if;

  if p_window_run_id is not null then
    -- Locked after the store, as every writer of a run that also locks the store takes them (save_order_window): two
    -- checkouts for one run queue here, so the counts below are never read by both before either has placed.
    select r.id, r.window_id, r.skipped, r.opens_at, r.cutoff_at, r.pickup_from, r.pickup_until, r.closed_at,
           w.deleted_at, w.max_orders, w.allow_modifiers, w.allow_notes
      into v_run_id, v_window_id, v_run_skipped, v_opens_at, v_cutoff_at, v_pickup_from, v_pickup_until,
           v_run_closed_at, v_window_deleted, v_max_orders, v_allow_modifiers, v_allow_notes
      from public.order_window_runs r
      join public.order_windows w on w.id = r.window_id
     where r.id = p_window_run_id and r.store_id = p_store_id
       for update of r;
    -- Closed by the close sweep (its count and prep list are taken): refused even on a clock that disagrees.
    if v_run_id is null or v_window_deleted is not null or v_run_skipped or v_run_closed_at is not null
       -- The caller's time plus the wait for the run's lock: a checkout that queued behind the close sweep began before
       -- the cutoff, and its transaction's time alone would still let it in (cancel_order's reason).
       or p_now + (clock_timestamp() - now()) < v_opens_at
       or p_now + (clock_timestamp() - now()) >= v_cutoff_at then
      raise exception using
        message = 'ORDER_WINDOW_CLOSED',
        detail = jsonb_build_object('runId', p_window_run_id)::text;
    end if;
    select l.menu_item_id, l.name
      into v_changed
      from jsonb_to_recordset(p_lines) as l(menu_item_id uuid, name text)
     where not exists (
       select 1 from public.order_window_items i where i.window_id = v_window_id and i.menu_item_id = l.menu_item_id
     )
     limit 1;
    if found then
      raise exception using
        message = 'ORDER_WINDOW_MIXED',
        detail = jsonb_build_object('menuItemId', v_changed.menu_item_id, 'name', v_changed.name)::text;
    end if;
  else
    if p_preorders_on then
      select l.menu_item_id, l.name
        into v_changed
        from jsonb_to_recordset(p_lines) as l(menu_item_id uuid, name text)
       where exists (
         select 1
           from public.order_window_items i
           join public.order_windows w on w.id = i.window_id
          where i.menu_item_id = l.menu_item_id and w.store_id = p_store_id and w.deleted_at is null
       )
       limit 1;
      if found then
        raise exception using
          message = 'ORDER_WINDOW_CLOSED',
          detail = jsonb_build_object('menuItemId', v_changed.menu_item_id, 'name', v_changed.name)::text;
      end if;
    end if;
    -- An ordinary order: the store must be taking orders now. A pre-order skips this (the window is the rule).
    if not v_store.accepting_orders and (v_store.paused_until is null or v_store.paused_until > now()) then
      raise exception using
        message = 'STORE_PAUSED',
        detail = jsonb_build_object('storeId', p_store_id, 'pausedUntil', v_store.paused_until)::text;
    end if;
    if not v_store.is_open then
      raise exception using message = 'STORE_CLOSED', detail = jsonb_build_object('storeId', p_store_id)::text;
    end if;
  end if;

  -- A note only where the store, and a pre-order's window, allow one.
  if not (v_store.allow_order_notes and v_allow_notes) then
    select l.menu_item_id, l.name
      into v_changed
      from jsonb_to_recordset(p_lines) as l(menu_item_id uuid, name text, note text)
     where nullif(btrim(l.note), '') is not null
     limit 1;
    if found or nullif(btrim(p_note), '') is not null then
      raise exception using
        message = 'NOTE_NOT_ALLOWED',
        detail = jsonb_build_object('menuItemId', v_changed.menu_item_id, 'name', v_changed.name)::text;
    end if;
  end if;

  if v_run_id is not null then
    if not v_allow_modifiers then
      select l.menu_item_id, l.name
        into v_changed
        from jsonb_to_recordset(p_lines) as l(menu_item_id uuid, name text, modifier_option_ids uuid[])
       where cardinality(coalesce(l.modifier_option_ids, '{}')) > 0
       limit 1;
      if found then
        raise exception using
          message = 'MODIFIERS_NOT_ALLOWED',
          detail = jsonb_build_object('menuItemId', v_changed.menu_item_id, 'name', v_changed.name)::text;
      end if;
    end if;

    if v_max_orders is not null and (
      select count(*) from public.orders
       where window_run_id = v_run_id and status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
    ) >= v_max_orders then
      raise exception using
        message = 'ORDER_WINDOW_FULL',
        detail = jsonb_build_object('runId', v_run_id)::text;
    end if;

    select a.menu_item_id, m.name, greatest(i.max_qty - coalesce(t.taken, 0), 0) as left_qty
      into v_full
      from (
        select l.menu_item_id, sum(l.quantity) as asked
          from jsonb_to_recordset(p_lines) as l(menu_item_id uuid, quantity integer)
         group by l.menu_item_id
      ) a
      join public.order_window_items i on i.window_id = v_window_id and i.menu_item_id = a.menu_item_id
      join public.menu_items m on m.id = a.menu_item_id
      cross join lateral (
        select sum(oi.quantity) as taken
          from public.order_items oi
          join public.orders o on o.id = oi.order_id
         where o.window_run_id = v_run_id and oi.menu_item_id = a.menu_item_id
           and o.status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
      ) t
     where i.max_qty is not null and coalesce(t.taken, 0) + a.asked > i.max_qty
     order by a.menu_item_id
     limit 1;
    if found then
      raise exception using
        message = 'ORDER_WINDOW_FULL',
        detail = jsonb_build_object(
          'runId', v_run_id, 'menuItemId', v_full.menu_item_id, 'name', v_full.name, 'available', v_full.left_qty
        )::text;
    end if;
  end if;

  -- The store's active policy version, as before (the share lock on the store waits for set_cancellation_policy).
  select id, version into v_policy
    from public.cancellation_policies where store_id = p_store_id and is_active;
  if p_policy_version is not null and coalesce(v_policy.version, 0) <> p_policy_version then
    raise exception using
      message = 'POLICY_CHANGED',
      detail = jsonb_build_object('storeId', p_store_id, 'version', coalesce(v_policy.version, 0))::text;
  end if;
  -- A pre-order's terms name its run's cutoff and pickup, as the API read them: moved since (by staff, under this lock),
  -- the summary the customer accepted is not the run it would hold. Same answer as a store policy saved meanwhile.
  if v_run_id is not null and p_policy_snapshot ? 'runCutoffAt' and (
       (p_policy_snapshot ->> 'runCutoffAt')::timestamptz is distinct from v_cutoff_at
       or (p_policy_snapshot ->> 'runPickupFrom')::timestamptz is distinct from v_pickup_from) then
    raise exception using
      message = 'POLICY_CHANGED',
      detail = jsonb_build_object('storeId', p_store_id, 'runId', v_run_id)::text;
  end if;

  for v_line in
    select *
      from rows from (
        jsonb_to_recordset(p_lines) as (menu_item_id uuid, name text, quantity integer)
      ) with ordinality as l(menu_item_id, name, quantity, line_number)
     order by menu_item_id
  loop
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
      if found and not v_available then
        raise exception using
          message = 'ITEM_UNAVAILABLE',
          detail = jsonb_build_object('menuItemId', v_line.menu_item_id, 'name', v_line.name, 'available', 0)::text;
      end if;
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

  -- As before, with a pre-order's lines priced with their item's fixed choices when the window allows no options
  -- (none when the store offers no options at all: price_order_line refuses options it is not asked to price).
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
           'note', nullif(btrim(l.note), ''),
           'reserved_quantity', case when l.line_number = any (v_reserved) then l.quantity else 0 end
         )),
         sum((p.priced ->> 'unit')::bigint * l.quantity)
    into v_priced, v_total_paise
    from rows from (
      jsonb_to_recordset(p_lines) as (
        menu_item_id uuid, quantity integer, unit_price_paise bigint, modifier_option_ids uuid[], note text
      )
    ) with ordinality as l(menu_item_id, quantity, unit_price_paise, modifier_option_ids, note, line_number)
    join public.menu_items m on m.id = l.menu_item_id and m.store_id = p_store_id
    left join public.order_window_items wi on wi.window_id = v_window_id and wi.menu_item_id = l.menu_item_id
    cross join lateral (
      select public.price_order_line(
        p_store_id, m.id, m.name, m.price_paise,
        case
          when v_run_id is null or v_allow_modifiers then l.modifier_option_ids
          when p_modifiers_enabled then wi.fixed_modifier_option_ids
          else '{}'::uuid[]
        end,
        p_modifiers_enabled
      ) as priced
    ) p;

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
    estimated_ready_at, idempotency_key, hold_expires_at, cancellation_policy_id, policy_snapshot,
    window_run_id, pickup_from, pickup_until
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
    coalesce(v_pickup_from, now() + make_interval(mins => (select prep_time_max_minutes from public.stores where id = p_store_id))),
    p_idempotency_key,
    clock_timestamp() + make_interval(secs => p_hold_seconds),
    case when p_policy_version is not null then v_policy.id end,
    p_policy_snapshot,
    v_run_id,
    v_pickup_from,
    v_pickup_until
  )
  returning id, order_number into v_order_id, v_order_number;

  insert into public.order_items (
    order_id, line_number, menu_item_id, name, unit_price_paise, base_unit_price_paise, quantity, line_total_paise,
    image_url, category, reserved_quantity, requested_modifier_option_ids, note
  )
  select v_order_id, l.line_number, l.menu_item_id, l.name, l.unit_price_paise, l.base_unit_price_paise, l.quantity,
         l.unit_price_paise * l.quantity, l.image_url, l.category, l.reserved_quantity,
         array(select x from unnest(coalesce(l.requested, '{}')) as x order by x), l.note
  from jsonb_to_recordset(v_priced) as l(
    line_number integer, menu_item_id uuid, name text, quantity integer, unit_price_paise bigint,
    base_unit_price_paise bigint, image_url text, category text, reserved_quantity integer, requested uuid[], note text
  );

  insert into public.order_item_modifiers (
    order_item_id, modifier_option_id, group_name, option_name, price_delta_paise, position
  )
  select oi.id, (a.value ->> 'option_id')::uuid, a.value ->> 'group_name', a.value ->> 'option_name',
         (a.value ->> 'price_delta_paise')::bigint, a.n
    from jsonb_to_recordset(v_priced) as l(line_number integer, applied jsonb)
    join public.order_items oi on oi.order_id = v_order_id and oi.line_number = l.line_number
    cross join lateral jsonb_array_elements(l.applied) with ordinality as a(value, n);

  perform public.emit_event(
    'order.checkout_started', 'order', v_order_id, p_store_id,
    jsonb_build_object('orderNumber', v_order_number) || case
      when v_run_id is not null then jsonb_build_object('windowRunId', v_run_id) else '{}'::jsonb end,
    p_actor, p_request_id
  );

  return v_order_id;
end;
$$;
