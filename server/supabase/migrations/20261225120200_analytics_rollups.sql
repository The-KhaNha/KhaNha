-- Analytics rollups (P7.1, P7 PR 06): a store's days, rebuilt from the orders, refunds and reviews, never from events.
-- An event (or a moved pre-order) only marks a store-day dirty, so a late, repeated or lost one cannot double-count.
-- docs/ANALYTICS.md defines every figure; only PAID orders count.

-- When the store accepted an order that waited for it, for the average acceptance time.
alter table public.orders add column accepted_at timestamptz;

create table public.analytics_store_daily (
  store_id uuid not null references public.stores (id) on delete cascade,
  business_date date not null,
  orders_paid integer not null default 0,
  orders_collected integer not null default 0,
  orders_expired integer not null default 0,
  orders_cancelled integer not null default 0,
  orders_rejected integer not null default 0,
  gross_sales_paise bigint not null default 0,
  refunds_paise bigint not null default 0,
  net_sales_paise bigint not null default 0,
  commission_paise bigint not null default 0,
  avg_accept_seconds integer,
  avg_prep_minutes numeric(12, 2),
  p90_prep_minutes numeric(12, 2),
  sla_breaches integer not null default 0,
  unique_customers integer not null default 0,
  new_customers integer not null default 0,
  rating_count integer not null default 0,
  rating_sum integer not null default 0,
  rebuilt_at timestamptz not null default now(),
  primary key (store_id, business_date)
);

create table public.analytics_item_daily (
  store_id uuid not null references public.stores (id) on delete cascade,
  business_date date not null,
  menu_item_id uuid not null references public.menu_items (id) on delete cascade,
  -- The brand template's item this one was copied from, so a brand view can group a dish across branches (ADR-001).
  template_item_id uuid,
  qty_sold integer not null,
  gross_sales_paise bigint not null,
  qty_refunded integer not null,
  primary key (store_id, business_date, menu_item_id)
);
create index analytics_item_daily_menu_item_idx on public.analytics_item_daily (menu_item_id);

create table public.analytics_store_hourly (
  store_id uuid not null references public.stores (id) on delete cascade,
  business_date date not null,
  -- The store's local clock hour; 0 to 3 belong to the business day before (04:00 rollover).
  hour smallint not null check (hour between 0 and 23),
  orders integer not null,
  avg_prep_minutes numeric(12, 2),
  primary key (store_id, business_date, hour)
);

create table public.analytics_dirty (
  store_id uuid not null references public.stores (id) on delete cascade,
  business_date date not null,
  primary key (store_id, business_date)
);

alter table public.analytics_store_daily enable row level security;
alter table public.analytics_item_daily enable row level security;
alter table public.analytics_store_hourly enable row level security;
alter table public.analytics_dirty enable row level security;
revoke all on table public.analytics_store_daily, public.analytics_item_daily, public.analytics_store_hourly,
  public.analytics_dirty from public, anon, authenticated;
grant select, insert, update, delete on table public.analytics_store_daily, public.analytics_item_daily,
  public.analytics_store_hourly, public.analytics_dirty to service_role;

-- accept_order (20261220164500_acceptance.sql), now recording accepted_at. Otherwise unchanged.
create or replace function public.accept_order(p_order_id uuid, p_actor jsonb default null, p_request_id text default null)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_order record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select status, order_number, store_id into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_order.status = 'PLACED' then
    return false;
  end if;
  if v_order.status <> 'AWAITING_ACCEPTANCE' then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  update public.orders set status = 'PLACED', accepted_at = now() where id = p_order_id;
  perform public.emit_event(
    'order.accepted', 'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'PLACED'),
    p_actor, p_request_id
  );
  return true;
end;
$$;

-- The paid orders of one store-day. The day is orders.business_date; an order without one (no pickup token) falls on
-- the business day it was created.
create function public.analytics_day_orders(p_store_id uuid, p_date date)
returns setof public.orders
language sql
stable
set search_path = ''
as $$
  select o.*
    from public.orders o
    join public.stores s on s.id = o.store_id
   where o.store_id = p_store_id
     and o.paid_at is not null
     and (o.business_date = p_date
          or (o.business_date is null and public.business_date(o.created_at, s.timezone) = p_date));
$$;

-- Recomputes one store-day and replaces its rows, so a second run changes nothing. A preparation time runs from
-- acceptance (or payment) to READY; a pre-order, paid days ahead, has none.
create function public.rebuild_store_day(p_store_id uuid, p_date date)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- The sweep and the nightly run may reach one day at once.
  perform pg_advisory_xact_lock(hashtextextended('analytics:' || p_store_id::text || p_date::text, 0));

  delete from public.analytics_store_daily where store_id = p_store_id and business_date = p_date;
  delete from public.analytics_item_daily where store_id = p_store_id and business_date = p_date;
  delete from public.analytics_store_hourly where store_id = p_store_id and business_date = p_date;

  insert into public.analytics_store_daily (
    store_id, business_date, orders_paid, orders_collected, orders_expired, orders_cancelled, orders_rejected,
    gross_sales_paise, refunds_paise, net_sales_paise, commission_paise, avg_accept_seconds, avg_prep_minutes,
    p90_prep_minutes, sla_breaches, unique_customers, new_customers, rating_count, rating_sum
  )
  with day as (
    select d.*,
           coalesce((select sum(r.amount_paise) from public.refunds r where r.order_id = d.id), 0)::bigint
             as refunded,
           case when d.window_run_id is null
                then extract(epoch from (d.ready_at - coalesce(d.accepted_at, d.paid_at))) / 60 end as prep
      from public.analytics_day_orders(p_store_id, p_date) d
  ),
  reviews as (
    select count(*)::integer as n, coalesce(sum(r.rating), 0)::integer as total
      from public.store_reviews r
     where r.status = 'PUBLISHED' and r.order_id in (select id from day)
  )
  select p_store_id, p_date,
         count(*),
         count(*) filter (where status = 'COLLECTED'),
         count(*) filter (where status = 'EXPIRED'),
         count(*) filter (where status = 'CANCELLED'),
         count(*) filter (where status = 'REJECTED'),
         coalesce(sum(total_paise), 0),
         coalesce(sum(refunded), 0),
         coalesce(sum(total_paise - refunded), 0),
         -- As post_order_settled takes it: on what the order kept, at the rate snapshotted at payment.
         coalesce(sum(round(greatest(total_paise - refunded, 0) * coalesce(commission_bps, 0) / 10000.0)), 0),
         round(avg(extract(epoch from (accepted_at - paid_at)))),
         avg(prep),
         percentile_cont(0.9) within group (order by prep),
         count(*) filter (where sla_breached_at is not null),
         count(distinct user_id),
         count(distinct user_id) filter (where not exists (
           select 1
             from public.orders e
             join public.stores s on s.id = e.store_id
            where e.user_id = day.user_id and e.store_id = p_store_id and e.paid_at is not null
              and coalesce(e.business_date, public.business_date(e.created_at, s.timezone)) < p_date
         )),
         (select n from reviews),
         (select total from reviews)
    from day;

  insert into public.analytics_item_daily (
    store_id, business_date, menu_item_id, template_item_id, qty_sold, gross_sales_paise, qty_refunded
  )
  select p_store_id, p_date, i.menu_item_id, m.template_item_id,
         sum(i.quantity),
         sum(i.line_total_paise),
         -- Refunds are by order, not by line: an item counts as refunded when its whole order was.
         coalesce(sum(i.quantity) filter (where
           (select coalesce(sum(r.amount_paise), 0) from public.refunds r where r.order_id = d.id) >= d.total_paise), 0)
    from public.analytics_day_orders(p_store_id, p_date) d
    join public.order_items i on i.order_id = d.id
    join public.menu_items m on m.id = i.menu_item_id
   group by i.menu_item_id, m.template_item_id;

  -- A pre-order loads the kitchen at its pickup time, not when it was paid.
  insert into public.analytics_store_hourly (store_id, business_date, hour, orders, avg_prep_minutes)
  select p_store_id, p_date,
         extract(hour from coalesce(d.pickup_from, d.paid_at) at time zone s.timezone),
         count(*),
         avg(extract(epoch from (d.ready_at - coalesce(d.accepted_at, d.paid_at))) / 60)
           filter (where d.window_run_id is null)
    from public.analytics_day_orders(p_store_id, p_date) d
    join public.stores s on s.id = p_store_id
   group by 3;
end;
$$;

-- The every-minute sweep: rebuilds up to p_limit dirty days. A day marked again while it is rebuilt stays marked (the
-- marker's insert waits for this transaction's delete, then lands). Returns how many it rebuilt.
create function public.rebuild_dirty_days(p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_day record;
  v_count integer := 0;
begin
  for v_day in
    with picked as (
      delete from public.analytics_dirty
       where (store_id, business_date) in (
         select store_id, business_date from public.analytics_dirty
          order by store_id, business_date
          limit p_limit
            for update skip locked
       )
      returning store_id, business_date
    )
    -- Locked in one order everywhere, so this and rebuild_yesterday cannot deadlock.
    select store_id, business_date from picked order by store_id, business_date
  loop
    perform public.rebuild_store_day(v_day.store_id, v_day.business_date);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Nightly: yesterday again for every café, whatever an event did or did not say.
create function public.rebuild_yesterday(p_now timestamptz default now())
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_store record;
  v_count integer := 0;
begin
  for v_store in select id, timezone from public.stores where not is_template order by id loop
    perform public.rebuild_store_day(v_store.id, public.business_date(p_now, v_store.timezone) - 1);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Day-marking for one store runs one transaction at a time: every insert into analytics_dirty first takes the store's
-- lock ('analytics_dirty:' and its id) and keeps it to commit. A run move marks days order by order, so without it two
-- moves at one store could hold each other's next key and deadlock.

-- Marks every day from p_from to p_to dirty, for one store or (null) every café: the backfill, and whatever rewrites
-- history. p_to defaults to today or the furthest pre-order day. Returns how many days it newly marked.
create function public.mark_analytics_dirty(p_store_id uuid, p_from date, p_to date default null)
returns integer
language sql
set search_path = ''
as $$
  -- Every store's lock in id order, so two markers of all the cafés cannot deadlock either.
  select pg_advisory_xact_lock(hashtextextended('analytics_dirty:' || id::text, 0))
    from public.stores
   where not is_template and (p_store_id is null or id = p_store_id)
   order by id;

  with marked as (
    insert into public.analytics_dirty (store_id, business_date)
    select s.id, d::date
      from public.stores s
     cross join generate_series(
       p_from::timestamp,
       coalesce(p_to, greatest(current_date, (select max(business_date) from public.orders)))::timestamp,
       interval '1 day'
     ) as d
     where not s.is_template and (p_store_id is null or s.id = p_store_id)
    on conflict do nothing
    returning 1
  )
  select count(*)::integer from marked;
$$;

-- What the worker calls for an order's, refund's or review's event: the order's store-day, by the rebuild's day rule,
-- and the customer's next paid day there, which stops counting them as new once an earlier paid order appears. Paid
-- never reverts, so no day after that one can change.
create function public.mark_analytics_order(p_order_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('analytics_dirty:' || store_id::text, 0))
    from public.orders
   where id = p_order_id;

  with marked as (
    select o.store_id, o.user_id, s.timezone,
           coalesce(o.business_date, public.business_date(o.created_at, s.timezone)) as business_date
      from public.orders o
      join public.stores s on s.id = o.store_id
     where o.id = p_order_id
  )
  insert into public.analytics_dirty (store_id, business_date)
  select store_id, business_date from marked
  union all
  (select m.store_id, coalesce(e.business_date, public.business_date(e.created_at, m.timezone))
     from marked m
     join public.orders e on e.user_id = m.user_id and e.store_id = m.store_id and e.paid_at is not null
    where coalesce(e.business_date, public.business_date(e.created_at, m.timezone)) > m.business_date
    order by 2
    limit 1)
  order by 1, 2
  on conflict do nothing;
$$;

-- A moved pre-order (a changed pickup time) leaves its old day, which no event names: mark both here, and the
-- customer's next paid day after the earlier of the two, whose new_customers the move may change.
create function public.mark_analytics_moved_day()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Once per order of a moved run; taking it again in the same transaction is free.
  perform pg_advisory_xact_lock(hashtextextended('analytics_dirty:' || new.store_id::text, 0));

  insert into public.analytics_dirty (store_id, business_date)
  select old.store_id, old.business_date
  union all
  select new.store_id, new.business_date
  union all
  (select e.store_id, coalesce(e.business_date, public.business_date(e.created_at, s.timezone))
     from public.orders e
     join public.stores s on s.id = e.store_id
    where e.user_id = new.user_id and e.store_id = new.store_id and e.paid_at is not null
      and coalesce(e.business_date, public.business_date(e.created_at, s.timezone))
          > least(old.business_date, new.business_date)
    order by 2
    limit 1)
  order by 1, 2
  on conflict do nothing;
  return null;
end;
$$;

create trigger orders_analytics_day_moved
  after update of business_date on public.orders
  for each row
  when (old.business_date is not null and new.business_date is not null and old.business_date <> new.business_date)
  execute function public.mark_analytics_moved_day();

revoke execute on function
  public.analytics_day_orders(uuid, date),
  public.rebuild_store_day(uuid, date),
  public.rebuild_dirty_days(integer),
  public.rebuild_yesterday(timestamptz),
  public.mark_analytics_dirty(uuid, date, date),
  public.mark_analytics_order(uuid),
  public.mark_analytics_moved_day()
from public, anon, authenticated;

grant execute on function
  public.analytics_day_orders(uuid, date),
  public.rebuild_store_day(uuid, date),
  public.rebuild_dirty_days(integer),
  public.rebuild_yesterday(timestamptz),
  public.mark_analytics_dirty(uuid, date, date),
  public.mark_analytics_order(uuid)
to service_role;

select pgmq.create('q_analytics');
insert into public.event_subscriptions (event_type, queue_name)
values ('order.*', 'q_analytics'), ('refund.*', 'q_analytics'), ('review.*', 'q_analytics');

select cron.schedule('analytics-rebuild', '* * * * *', $$select public.rebuild_dirty_days()$$);
-- 22:47 UTC is 04:17 IST, just after the business day rolls over.
select cron.schedule('analytics-nightly', '47 22 * * *', $$select public.rebuild_yesterday()$$);

-- The demo reset wipes orders, so the rollups made from them go too (re-created from 20261225110000_reviews.sql, same
-- signature and grants).
create or replace function public.reset_demo_orders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.database_environment) then
    raise exception using message = 'DEMO_RESET_REFUSED',
      hint = 'This database is not marked local or staging (public.database_environment), so it is treated as production.';
  end if;
  -- The only way past the ledger's truncate guards: as their owner, inside this one transaction.
  alter table public.ledger_entries disable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions disable trigger ledger_transactions_no_truncate;
  truncate public.analytics_store_daily, public.analytics_item_daily, public.analytics_store_hourly,
    public.analytics_dirty, public.item_ratings, public.store_reviews, public.rating_aggregates, public.ledger_entries,
    public.ledger_transactions, public.ledger_accounts, public.complaints, public.refunds, public.payments,
    public.order_item_modifiers, public.order_items, public.orders restart identity;
  insert into public.ledger_accounts (type)
  select t from unnest(enum_range(null::public.ledger_account_type)) as t where t <> 'VENDOR_PAYABLE';
  alter table public.ledger_entries enable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions enable trigger ledger_transactions_no_truncate;
end;
$$;
