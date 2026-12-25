-- Placing a pre-order (P7-B PR 11, P7-B.5; docs/PAYMENTS.md "Pre-orders"): a checkout names the run it is for, and
-- create_checkout holds it to that run's rules under the run's lock; confirm_payment promises the run's pickup time.
-- Notes per line, and a store's switch for notes. An ordinary checkout is unchanged.

alter table public.orders
  -- The run's pickup window as it was when the order was placed (the order page, the board and the SLA read these).
  add column pickup_from timestamptz,
  add column pickup_until timestamptz,
  add constraint orders_pickup_window_check check (
    (window_run_id is null and pickup_from is null and pickup_until is null)
    or (window_run_id is not null and pickup_from < pickup_until)
  );

alter table public.order_items
  -- LIMITS.noteMax (server/src/schemas/limits.ts).
  add column note text check (char_length(note) between 1 and 200);

alter table public.stores
  add column allow_order_notes boolean not null default true;

-- Every store setting stays audited (20261221160000_order_deadlines.sql): the notes switch joins the list.
drop trigger stores_settings_audit on public.stores;
create trigger stores_settings_audit
  after update of max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close,
    staff_can_edit_stock, prep_group_minutes, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders,
    eta_queue_minutes, eta_buffer_minutes, eta_max_minutes, acceptance_mode, acceptance_timeout_seconds,
    sla_buffer_minutes, banner_auto_off, pickup_window_minutes, allow_order_notes
  on public.stores
  for each row execute function public.audit_row_change(
    'store_settings.changed', 'max_quantity_per_item', 'low_stock_threshold', 'staff_order_list_limit',
    'last_order_minutes_before_close', 'staff_can_edit_stock', 'prep_group_minutes', 'eta_base_minutes',
    'eta_extra_item_minutes', 'eta_parallel_orders', 'eta_queue_minutes', 'eta_buffer_minutes', 'eta_max_minutes',
    'acceptance_mode', 'acceptance_timeout_seconds', 'sla_buffer_minutes', 'banner_auto_off', 'pickup_window_minutes',
    'allow_order_notes'
  );

-- The orders that still hold a place in a run (its max_orders and each item's max_qty count them).
create index orders_window_run_live_idx on public.orders (window_run_id)
  where window_run_id is not null and status not in ('ABANDONED', 'CANCELLED', 'REJECTED');

drop function public.create_checkout(uuid, uuid, text, jsonb, integer, integer, jsonb, text, text, uuid, jsonb, text, boolean);

-- create_checkout (20261201094709_checkout_holds.sql), with these changes; the new parameters all have defaults, so the
-- API deployed before this one keeps calling it unchanged:
--   * p_window_run_id: the run this cart is for. The run must be this store's, not skipped, of a live window, and open
--     at p_now (opens_at <= p_now < cutoff_at), else ORDER_WINDOW_CLOSED; every line must be one of its window's items,
--     else ORDER_WINDOW_MIXED. The run is locked, and its max_orders and each item's max_qty are counted over its
--     orders that still hold a place: a full run is ORDER_WINDOW_FULL. Options the window does not allow are
--     MODIFIERS_NOT_ALLOWED, and the item's fixed choices are cooked instead. The order copies the run's pickup
--     window, and its estimated ready time is the pickup's start. The store's open and pause checks are skipped (the
--     window is the rule); a store that is not ACTIVE is still unknown.
--   * p_preorders_on (the order_windows flag): without a run, a line whose item is in a live window is
--     ORDER_WINDOW_CLOSED (the API picks the open run when there is one, so none was open).
--   * a note per line (p_lines' `note`). A note, on the order or a line, is NOTE_NOT_ALLOWED unless the store allows
--     notes and, for a pre-order, its window does too.
--   * p_policy_snapshot is stored whenever it is given: a pre-order's is the pre-order rule, not the store's policy.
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
       or p_now < v_opens_at or p_now >= v_cutoff_at then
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

revoke execute on function
  public.create_checkout(
    uuid, uuid, text, jsonb, integer, integer, jsonb, text, text, uuid, jsonb, text, boolean, uuid, boolean, timestamptz
  )
  from public, anon, authenticated;
grant execute on function
  public.create_checkout(
    uuid, uuid, text, jsonb, integer, integer, jsonb, text, text, uuid, jsonb, text, boolean, uuid, boolean, timestamptz
  )
  to service_role;

-- confirm_payment (20261220100200_confirm_payment.sql), with a pre-order's branch; same signature, so the grants stand:
--   * paid after its hold was let go, a pre-order whose run has closed, been skipped or filled up since is REJECTED and
--     refunded in full (LATE_PAYMENT), as one whose stock is gone;
--   * otherwise it is PLACED, never AWAITING_ACCEPTANCE (the café agreed to the run when it set it up), its promise is
--     the pickup's start and its SLA deadline the pickup's end, and its pickup token is drawn for the pickup day.
create or replace function public.confirm_payment(
  p_order_id uuid,
  p_provider text,
  p_gateway_order_id text,
  p_amount_paise bigint,
  p_method text,
  p_paid_at timestamptz,
  p_acceptance_enabled boolean,
  p_promised_minutes integer default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_payment record;
  v_store record;
  v_line record;
  v_run record;
  v_restocked boolean := true;
  -- The pre-order lost its place in its run (closed, skipped or full) while it was not paid for.
  v_place_gone boolean := false;
  v_next public.order_status;
  v_promise timestamptz;
  v_business_date date;
  v_token text;
  -- The pre-order's run has had its reminder sweep.
  v_reminded boolean := false;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select id, status, order_number, total_paise, store_id, window_run_id, pickup_from, pickup_until into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  select id, state into v_payment
    from public.payments
   where order_id = p_order_id and provider = p_provider and gateway_order_id = p_gateway_order_id
     for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_payment.state in ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') then
    return v_order.status;
  end if;
  if p_amount_paise is distinct from v_order.total_paise then
    raise exception using
      message = 'PAYMENT_AMOUNT_MISMATCH',
      detail = jsonb_build_object('orderId', p_order_id, 'paidPaise', p_amount_paise, 'totalPaise', v_order.total_paise)::text;
  end if;
  if v_order.status not in ('PENDING_PAYMENT', 'ABANDONED') then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  select commission_bps, acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes, prep_time_max_minutes, timezone
    into v_store from public.stores where id = v_order.store_id;

  if v_order.status = 'ABANDONED' and v_order.window_run_id is not null then
    -- Its place in the run was given up with its hold: it may take one again only while the run still takes orders.
    -- The run's lock, as a checkout for it takes it, so the count is not read by both at once.
    select r.skipped, r.cutoff_at, w.max_orders, w.deleted_at into v_run
      from public.order_window_runs r
      join public.order_windows w on w.id = r.window_id
     where r.id = v_order.window_run_id
       for update of r;
    if v_run.skipped or v_run.deleted_at is not null or now() >= v_run.cutoff_at
       or (v_run.max_orders is not null and (
         select count(*) from public.orders
          where window_run_id = v_order.window_run_id and id <> p_order_id
            and status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
       ) >= v_run.max_orders)
       -- Each item's max_qty too: others may have taken its last portions while this one held none.
       or exists (
         select 1
           from public.order_items mine
           join public.order_window_runs r on r.id = v_order.window_run_id
           join public.order_window_items i on i.window_id = r.window_id and i.menu_item_id = mine.menu_item_id
          where mine.order_id = p_order_id and i.max_qty is not null
          group by mine.menu_item_id, i.max_qty
         having sum(mine.quantity) + coalesce((
           select sum(oi.quantity)
             from public.order_items oi
             join public.orders o on o.id = oi.order_id
            where o.window_run_id = v_order.window_run_id and o.id <> p_order_id
              and oi.menu_item_id = mine.menu_item_id
              and o.status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
         ), 0) > i.max_qty
       ) then
      v_place_gone := true;
    end if;
  end if;

  if v_order.status = 'ABANDONED' and not v_place_gone then
    begin
      perform 1
        from public.menu_items
       where id in (select menu_item_id from public.order_items where order_id = p_order_id)
       order by id
         for no key update;
      for v_line in
        select oi.id, oi.menu_item_id, oi.quantity, m.stock_quantity
          from public.order_items oi
          join public.menu_items m on m.id = oi.menu_item_id
         where oi.order_id = p_order_id
         order by oi.menu_item_id, oi.line_number
      loop
        continue when v_line.stock_quantity is null;
        update public.menu_items
           set stock_quantity = stock_quantity - v_line.quantity
         where id = v_line.menu_item_id and stock_quantity >= v_line.quantity;
        if not found then
          raise exception using message = 'LATE_STOCK_GONE';
        end if;
        update public.order_items set reserved_quantity = v_line.quantity where id = v_line.id;
      end loop;
    exception
      when raise_exception then
        if sqlerrm <> 'LATE_STOCK_GONE' then
          raise;
        end if;
        v_restocked := false;
    end;
  end if;

  update public.payments
     set state = 'PAID', paid_at = coalesce(p_paid_at, now()), method = left(p_method, 40)
   where id = v_payment.id;
  perform public.post_journal(
    'PAYMENT_CONFIRMED', p_order_id,
    jsonb_build_array(
      jsonb_build_object('account', 'GATEWAY_CLEARING', 'direction', 'DEBIT', 'amountPaise', v_order.total_paise),
      jsonb_build_object('account', 'CUSTOMER_FUNDS', 'direction', 'CREDIT', 'amountPaise', v_order.total_paise)
    ),
    'PAYMENT_CONFIRMED:' || v_payment.id,
    p_gateway_order_id
  );
  perform public.emit_event(
    'payment.confirmed', 'payment', v_payment.id, v_order.store_id,
    jsonb_build_object('orderId', p_order_id, 'provider', p_provider), p_actor, p_request_id
  );

  if v_place_gone or not v_restocked then
    update public.orders
       set status = 'REJECTED', payment_status = 'PAID', paid_at = coalesce(p_paid_at, now()), hold_expires_at = null
     where id = p_order_id;
    perform public.request_refund(p_order_id, v_order.total_paise, 'LATE_PAYMENT', p_actor, p_request_id);
    perform public.emit_event(
      'order.rejected', 'order', p_order_id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'REJECTED',
                         'reason', case when v_place_gone then 'ORDER_WINDOW_CLOSED_AFTER_PAYMENT'
                           else 'STOCK_UNAVAILABLE_AFTER_PAYMENT' end),
      p_actor, p_request_id
    );
    return 'REJECTED';
  end if;

  if v_order.window_run_id is not null then
    v_promise := v_order.pickup_from;
    v_next := 'PLACED';
  else
    v_promise := now() + make_interval(mins => case
      when p_promised_minutes between 1 and 600 then p_promised_minutes
      else v_store.prep_time_max_minutes
    end);
    v_next := case
      when p_acceptance_enabled and (
        v_store.acceptance_mode = 'ALL'
        or (v_store.acceptance_mode = 'LIMITED_ITEMS'
            and exists (select 1 from public.order_items where order_id = p_order_id and reserved_quantity > 0))
      ) then 'AWAITING_ACCEPTANCE'
      else 'PLACED'
    end;
  end if;

  update public.orders
     set status = v_next,
         payment_status = 'PAID',
         paid_at = coalesce(p_paid_at, now()),
         hold_expires_at = null,
         commission_bps = coalesce(v_store.commission_bps, (select default_commission_bps from public.site_settings)),
         estimated_ready_at = v_promise,
         promised_ready_at = v_promise,
         sla_deadline = coalesce(v_order.pickup_until, v_promise + make_interval(mins => v_store.sla_buffer_minutes)),
         acceptance_deadline = case when v_next = 'AWAITING_ACCEPTANCE'
           then now() + make_interval(secs => v_store.acceptance_timeout_seconds) end
   where id = p_order_id;

  -- Last, after the stock locks: the counter row is the one lock every order at this store shares. A pre-order's token
  -- is the pickup day's, so it is called out with that day's orders, not the day it was paid.
  if v_order.window_run_id is not null then
    -- `for share` waits for a reminder sweep under way (it locks the run for update), or makes the sweep skip the run
    -- until this order is visible to it: one of the two reminds it. Before the counter row, so nobody waits holding it.
    select reminded_at is not null and not skipped into v_reminded
      from public.order_window_runs where id = v_order.window_run_id for share;
    v_business_date := public.business_date(v_order.pickup_from, v_store.timezone);
    v_token := public.next_pickup_token(v_order.store_id, v_business_date);
    update public.orders set business_date = v_business_date, pickup_token = v_token where id = p_order_id;
  else
    v_token := public.give_pickup_token(p_order_id, v_order.store_id);
  end if;
  perform public.emit_event(
    case when v_next = 'PLACED' then 'order.placed' else 'order.awaiting_acceptance' end,
    'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'pickupToken', v_token),
    p_actor, p_request_id
  );
  if v_reminded and v_order.pickup_until > now() then
    perform public.emit_event(
      'order.pickup_soon', 'order', p_order_id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'status', v_next, 'windowRunId', v_order.window_run_id),
      p_actor, p_request_id
    );
  end if;
  return v_next;
end;
$$;
