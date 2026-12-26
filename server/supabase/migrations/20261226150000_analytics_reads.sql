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

-- The 24 clock hours over the range, an hour with no orders as zero. An hour's preparation time is each day's average
-- weighted by that day's orders in the hour.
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
             round(sum(d.avg_prep_minutes * d.orders)
                   / nullif(sum(d.orders) filter (where d.avg_prep_minutes is not null), 0), 2) as avg_prep_minutes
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
