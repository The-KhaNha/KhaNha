-- Analytics reads (P7.1, P7 PR 07): what the read API sums over a date range, from the rollups and the ledger. Read-only:
-- no table, no write. A store's days are a plain select of analytics_store_daily (at most 400 rows); everything that
-- groups is here, so it runs as one statement next to the data. docs/ANALYTICS.md "Reading a range" has the rules.

-- Per dish over the range: what it sold, earned and had refunded, with its current name, best sellers first (or last,
-- p_bottom). The bottom list also holds the store's live dishes that sold nothing, which have no rollup row at all.
create function public.analytics_store_items(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_bottom boolean,
  p_limit integer
)
returns table (
  menu_item_id uuid,
  name text,
  qty_sold bigint,
  gross_sales_paise bigint,
  qty_refunded bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with sold as (
    select d.menu_item_id,
           sum(d.qty_sold)::bigint as qty_sold,
           sum(d.gross_sales_paise)::bigint as gross_sales_paise,
           sum(d.qty_refunded)::bigint as qty_refunded
      from public.analytics_item_daily d
     where d.store_id = p_store_id and d.business_date between p_from and p_to
     group by d.menu_item_id
  )
  select m.id, m.name, coalesce(s.qty_sold, 0), coalesce(s.gross_sales_paise, 0), coalesce(s.qty_refunded, 0)
    from public.menu_items m
    left join sold s on s.menu_item_id = m.id
   where m.store_id = p_store_id
     and (s.menu_item_id is not null or (p_bottom and m.archived_at is null))
   order by case when p_bottom then coalesce(s.qty_sold, 0) end asc,
            case when not p_bottom then s.qty_sold end desc,
            m.name, m.id
   limit p_limit;
$$;

-- An hour's preparation average is over the orders it measured (not pre-orders, not orders never marked READY), so a
-- range weights each day by that count, not by all its orders. Null on rows rolled up before this column: those weigh
-- by their orders, as before, until the day is rebuilt.
alter table public.analytics_store_hourly add column prep_orders integer;

-- As in 20261225120200_analytics_rollups.sql, now also recording each hour's measured orders.
create or replace function public.rebuild_store_day(p_store_id uuid, p_date date)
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
  insert into public.analytics_store_hourly (store_id, business_date, hour, orders, avg_prep_minutes, prep_orders)
  select p_store_id, p_date,
         extract(hour from coalesce(d.pickup_from, d.paid_at) at time zone s.timezone),
         count(*),
         avg(extract(epoch from (d.ready_at - coalesce(d.accepted_at, d.paid_at))) / 60)
           filter (where d.window_run_id is null),
         count(d.ready_at) filter (where d.window_run_id is null)
    from public.analytics_day_orders(p_store_id, p_date) d
    join public.stores s on s.id = p_store_id
   group by 3;
end;
$$;

-- The 24 clock hours over the range, an hour with no orders as zero. An hour's preparation time is each day's average
-- weighted by the orders it measured that day (prep_orders; orders on a row from before that column).
create function public.analytics_store_hours(p_store_id uuid, p_from date, p_to date)
returns table (hour integer, orders bigint, avg_prep_minutes numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select h.hour, coalesce(a.orders, 0), a.avg_prep_minutes
    from generate_series(0, 23) as h (hour)
    left join (
      select d.hour,
             sum(d.orders)::bigint as orders,
             round(sum(d.avg_prep_minutes * coalesce(d.prep_orders, d.orders))
                   / nullif(sum(coalesce(d.prep_orders, d.orders)) filter (where d.avg_prep_minutes is not null), 0),
                   2) as avg_prep_minutes
        from public.analytics_store_hourly d
       where d.store_id = p_store_id and d.business_date between p_from and p_to
       group by d.hour
    ) a on a.hour = h.hour
   order by h.hour;
$$;

-- The store's VENDOR_PAYABLE by business day of the transaction (the café's day, rolling over at 04:00, as the summary's
-- days): what was credited (held for the store) and debited (paid out or reversed). Only days with a movement; none
-- for a store whose account does not exist yet.
-- ponytail: reads the account's whole history to keep the range's days (no index on occurred_at); a store-day ledger
-- rollup if a busy store's payouts measure slow.
create function public.analytics_store_payouts(p_store_id uuid, p_from date, p_to date)
returns table (business_date date, credited_paise bigint, debited_paise bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select public.business_date(t.occurred_at, s.timezone),
         coalesce(sum(e.amount_paise) filter (where e.direction = 'CREDIT'), 0)::bigint,
         coalesce(sum(e.amount_paise) filter (where e.direction = 'DEBIT'), 0)::bigint
    from public.ledger_accounts a
    join public.stores s on s.id = a.store_id
    join public.ledger_entries e on e.account_id = a.id
    join public.ledger_transactions t on t.id = e.transaction_id
   where a.type = 'VENDOR_PAYABLE' and a.store_id = p_store_id
     and public.business_date(t.occurred_at, s.timezone) between p_from and p_to
   group by 1
   order by 1;
$$;

-- What the platform owes the store now: its VENDOR_PAYABLE's credits less its debits; 0 with no account yet.
create function public.analytics_vendor_balance(p_store_id uuid)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(case e.direction when 'CREDIT' then e.amount_paise else -e.amount_paise end), 0)::bigint
    from public.ledger_accounts a
    join public.ledger_entries e on e.account_id = a.id
   where a.type = 'VENDOR_PAYABLE' and a.store_id = p_store_id;
$$;

-- Every branch of the brand (not its template, any status) with its range's sums, a branch with no days as zeros. Only
-- the figures that add up: an average, a percentile or a distinct count of days cannot be summed.
create function public.analytics_brand_summary(p_brand_id uuid, p_from date, p_to date)
returns table (
  store_id uuid,
  name text,
  slug text,
  orders_paid bigint,
  orders_collected bigint,
  orders_expired bigint,
  orders_cancelled bigint,
  orders_rejected bigint,
  gross_sales_paise bigint,
  refunds_paise bigint,
  net_sales_paise bigint,
  commission_paise bigint,
  sla_breaches bigint,
  new_customers bigint,
  rating_count bigint,
  rating_sum bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select s.id, s.name, s.slug,
         d.orders_paid,
         d.orders_collected,
         d.orders_expired,
         d.orders_cancelled,
         d.orders_rejected,
         d.gross_sales_paise,
         d.refunds_paise,
         d.net_sales_paise,
         d.commission_paise,
         d.sla_breaches,
         d.new_customers,
         d.rating_count,
         d.rating_sum
    from public.stores s
    -- Per branch, so each is one range of the rollup's primary key whatever the brand's share of the stores.
    cross join lateral (
      select coalesce(sum(r.orders_paid), 0)::bigint as orders_paid,
             coalesce(sum(r.orders_collected), 0)::bigint as orders_collected,
             coalesce(sum(r.orders_expired), 0)::bigint as orders_expired,
             coalesce(sum(r.orders_cancelled), 0)::bigint as orders_cancelled,
             coalesce(sum(r.orders_rejected), 0)::bigint as orders_rejected,
             coalesce(sum(r.gross_sales_paise), 0)::bigint as gross_sales_paise,
             coalesce(sum(r.refunds_paise), 0)::bigint as refunds_paise,
             coalesce(sum(r.net_sales_paise), 0)::bigint as net_sales_paise,
             coalesce(sum(r.commission_paise), 0)::bigint as commission_paise,
             coalesce(sum(r.sla_breaches), 0)::bigint as sla_breaches,
             coalesce(sum(r.new_customers), 0)::bigint as new_customers,
             coalesce(sum(r.rating_count), 0)::bigint as rating_count,
             coalesce(sum(r.rating_sum), 0)::bigint as rating_sum
        from public.analytics_store_daily r
       where r.store_id = s.id and r.business_date between p_from and p_to
    ) d
   where s.brand_id = p_brand_id and not s.is_template
   order by s.name, s.id;
$$;

revoke all on function
  public.analytics_store_items(uuid, date, date, boolean, integer),
  public.analytics_store_hours(uuid, date, date),
  public.analytics_store_payouts(uuid, date, date),
  public.analytics_vendor_balance(uuid),
  public.analytics_brand_summary(uuid, date, date)
from public, anon, authenticated;

grant execute on function
  public.analytics_store_items(uuid, date, date, boolean, integer),
  public.analytics_store_hours(uuid, date, date),
  public.analytics_store_payouts(uuid, date, date),
  public.analytics_vendor_balance(uuid),
  public.analytics_brand_summary(uuid, date, date)
to service_role;
