-- P6.2 pickup (plan PRs 04 and 05, built on today's simulated payment): a per-day token per store, given when
-- place_order makes the order PLACED, and how its collection was verified. The 6-digit code is never stored: the API
-- derives it from PICKUP_CODE_SECRET and the order id, and tells collect_order whether the one typed was right.

-- One counter per store and business day; the upsert in next_pickup_token serialises placements at one store, so the
-- day's tokens are distinct and, because the counter moves in the placement's own transaction, gapless.
create table public.store_token_counters (
  store_id uuid not null references public.stores (id) on delete cascade,
  business_date date not null,
  last_value integer not null default 0 check (last_value >= 0),
  primary key (store_id, business_date)
);
alter table public.store_token_counters enable row level security;
revoke all on table public.store_token_counters from public, anon, authenticated, service_role;
-- Written only by next_pickup_token, which runs as its caller (the API's service role).
grant select, insert, update on table public.store_token_counters to service_role;

alter table public.stores
  add column token_prefix text not null default 'A' check (token_prefix ~ '^[A-Z]{1,3}$');

alter table public.orders
  add column business_date date,
  add column pickup_token text,
  add column pickup_verified_at timestamptz,
  add column pickup_method text check (pickup_method in ('QR', 'CODE', 'MANUAL')),
  add column pickup_failed_attempts smallint not null default 0 check (pickup_failed_attempts >= 0);

create unique index orders_store_day_token_idx on public.orders (store_id, business_date, pickup_token)
  where pickup_token is not null;
-- The counter screen and the code check read a store's ready orders on every poll and every check.
create index orders_store_ready_idx on public.orders (store_id) where status in ('READY', 'EXPIRED');

-- The store-local date a moment belongs to. The day rolls over at 04:00 store-local (a platform constant, the
-- roadmap's decision 15), so an order paid at 00:30 after a late shift counts with the evening before.
create function public.business_date(p_at timestamptz, p_timezone text)
returns date
language sql
stable
set search_path = ''
as $$
  select ((p_at at time zone p_timezone) - interval '4 hours')::date;
$$;

-- The store's next token for a business day: its prefix, a dash and at least three digits (A-007, A-1204).
create function public.next_pickup_token(p_store_id uuid, p_business_date date)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_value integer;
  v_prefix text;
begin
  insert into public.store_token_counters as c (store_id, business_date, last_value)
  values (p_store_id, p_business_date, 1)
  on conflict (store_id, business_date) do update set last_value = c.last_value + 1
  returning last_value into v_value;
  select token_prefix into v_prefix from public.stores where id = p_store_id;
  return v_prefix || '-' || lpad(v_value::text, greatest(3, length(v_value::text)), '0');
end;
$$;

revoke execute on function public.business_date(timestamptz, text) from public, anon, authenticated;
grant execute on function public.business_date(timestamptz, text) to service_role;
revoke execute on function public.next_pickup_token(uuid, date) from public, anon, authenticated;
grant execute on function public.next_pickup_token(uuid, date) to service_role;

-- place_order, from its last body (20261202122713_eta_settings.sql); new: the order gets its business date and token
-- as it becomes PLACED, and order.placed names the token. A refused placement rolls the counter back with it.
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
  p_modifiers_enabled boolean default false,
  p_promised_minutes integer default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_order_number integer;
  v_business_date date;
  v_token text;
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

  -- Last, after the stock locks create_checkout took in id order: the counter row is the one lock every placement at
  -- this store shares, held for the shortest time.
  v_business_date := public.business_date(now(), (select timezone from public.stores where id = p_store_id));
  v_token := public.next_pickup_token(p_store_id, v_business_date);

  update public.orders
     set status = 'PLACED', payment_status = p_payment_status, hold_expires_at = null,
         business_date = v_business_date, pickup_token = v_token,
         estimated_ready_at = case
           when p_promised_minutes between 1 and 600 then now() + make_interval(mins => p_promised_minutes)
           else estimated_ready_at
         end
   where id = v_order_id
  returning order_number into v_order_number;

  perform public.emit_event(
    'order.placed', 'order', v_order_id, p_store_id,
    jsonb_build_object('orderNumber', v_order_number, 'pickupToken', v_token),
    p_actor, p_request_id
  );
  return v_order_id;
end;
$$;

-- Collects an order, saying how the pickup was verified. For QR and CODE the API has compared the code
-- (`p_code_ok`); a wrong one counts against the order, and after five the order is locked to everything but MANUAL
-- (staff checked the name and phone), which always works and is audited like any status change. Answers COLLECTED,
-- REPEATED (already collected: nothing changes), WRONG_CODE or LOCKED; a code is judged only while the order can be
-- collected, so another status gets update_order_status's INVALID_STATUS_TRANSITION. Checked and counted under the
-- order's lock, so parallel guesses cannot pass the limit together.
create function public.collect_order(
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
  return 'COLLECTED';
end;
$$;

revoke execute on function public.collect_order(uuid, text, boolean, public.order_status[], jsonb, text)
  from public, anon, authenticated;
grant execute on function public.collect_order(uuid, text, boolean, public.order_status[], jsonb, text)
  to service_role;

-- Per store: whether the board asks for the pickup code before handing over (off: one tap collects, recorded MANUAL).
insert into public.feature_flags (key, description, enabled, client_visible)
values ('pickup_qr', 'Staff check the pickup code (QR or 6 digits) before handing an order over (P6.2).', false, true);
