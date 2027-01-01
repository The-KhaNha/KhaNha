# Analytics

What every figure means and the SQL that computes it (P7.1). Tables: [SCHEMA.md](SCHEMA.md#analytics-rollups). The
queue and schedules that keep them current: [JOBS.md](JOBS.md#analytics).

## Rules

- **Rebuilt, never counted up.** `rebuild_store_day(store, date)` recomputes one café's day from `orders`,
  `order_items`, `refunds` and `store_reviews` and replaces its rows. An event only says which day to rebuild, so a
  late, repeated or lost event cannot double-count.
- **The day** is `orders.business_date`, the café's local day, rolling over at 04:00. An order with none (no pickup
  token) falls on `business_date(created_at, stores.timezone)`.
- **Only paid orders count** (`orders.paid_at` is set). An abandoned or unpaid checkout appears nowhere.
- **Money is paise** (`bigint`). Months are sums of days, taken at read time.

## Store day (`analytics_store_daily`)

`day` below is the café's paid orders of that date (`analytics_day_orders(store, date)`), and `refunded` each one's
`sum(refunds.amount_paise)`, in any state: a refund is owed from the moment it is asked for. A refund made later
changes the order's day, not the day of the refund.

| Column                       | Meaning                                                  | SQL over `day`                                                                                      |
| ---------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `orders_paid`                | orders paid for                                          | `count(*)`                                                                                          |
| `orders_collected`           | handed over                                              | `count(*) filter (where status = 'COLLECTED')`                                                      |
| `orders_expired`             | ready but never collected                                | `... status = 'EXPIRED'`                                                                            |
| `orders_cancelled`           | cancelled after payment                                  | `... status = 'CANCELLED'`                                                                          |
| `orders_rejected`            | rejected after payment                                   | `... status = 'REJECTED'`                                                                           |
| `gross_sales_paise`          | what customers paid                                      | `sum(total_paise)`                                                                                  |
| `refunds_paise`              | what goes back to them                                   | `sum(refunded)`                                                                                     |
| `net_sales_paise`            | gross less refunds                                       | `sum(total_paise - refunded)`                                                                       |
| `commission_paise`           | the platform's share of what each order kept             | `sum(round(greatest(total_paise - refunded, 0) * coalesce(commission_bps, 0) / 10000.0))`           |
| `avg_accept_seconds`         | payment to the store's Accept, for orders that waited    | `round(avg(extract(epoch from (accepted_at - paid_at))))`                                           |
| `avg_prep_minutes`           | acceptance (else payment) to READY, pre-orders left out  | `avg(extract(epoch from (ready_at - coalesce(accepted_at, paid_at))) / 60)` with no `window_run_id` |
| `p90_prep_minutes`           | nine in ten orders were ready within this                | `percentile_cont(0.9) within group (order by` the same `)`                                          |
| `sla_breaches`               | orders that broke the promised time                      | `count(*) filter (where sla_breached_at is not null)`                                               |
| `unique_customers`           | different people                                         | `count(distinct user_id)`                                                                           |
| `new_customers`              | people with no paid order at this café on an earlier day | `unique_customers` filtered by `not exists` an earlier one                                          |
| `rating_count`, `rating_sum` | published ratings of that day's orders                   | `count(*)`, `sum(store_reviews.rating)` where `status = 'PUBLISHED'`                                |

Orders accepted before `orders.accepted_at` existed have no acceptance time and are left out of that average.

## Item day (`analytics_item_daily`)

One row per menu item sold that day. `template_item_id` is the brand template's item it was copied from.

| Column              | SQL                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| `qty_sold`          | `sum(order_items.quantity)` over `day`                                                              |
| `gross_sales_paise` | `sum(order_items.line_total_paise)`                                                                 |
| `qty_refunded`      | the quantity on orders refunded in full (`refunded >= total_paise`): refunds are by order, not line |

An item that sold nothing has no row: a "least popular" list left-joins the menu.

## Store hour (`analytics_store_hourly`)

`hour` is the café's clock hour (0–23) of `coalesce(pickup_from, paid_at)`: a pre-order loads the kitchen at pickup
time. Hours 0–3 belong to the business day before. `orders` is `count(*)`, `avg_prep_minutes` as above.

## Reading a range

The read API ([API.md](API.md#analytics), `analytics.store`) sums these rows over `from`–`to`, at most 400 days, at read
time. `server/src/domain/analytics.ts` holds the rules and `20261226150000_analytics_reads.sql` the SQL that groups.

- **Every day of the range.** A day with no `analytics_store_daily` row is a zero row: counts and paise 0, no average,
  0 customers. The payouts' days are filled the same way.
- **A month is the sum of its days in the range** (a range from the 15th sums half a month). Counts and paise add up,
  and so do `new_customers` (a customer is new at a café on one day only) and `rating_count` and `rating_sum`.
- **What does not add up is null** in a month, the range's totals and a brand's sums: `avg_accept_seconds` and
  `avg_prep_minutes` (each is an average over orders the rollup does not count: those accepted, those with a
  preparation time; weighing by `orders_paid` instead would be wrong), `p90_prep_minutes` (a percentile cannot be
  summed) and `unique_customers` (the same person on two days is one customer). Averaging the days' averages would weigh
  a quiet day like a busy one, so nothing is shown instead.
- **A rating** over any span is `rating_sum / rating_count`, null with no rating: never an average of averages.
- **Dishes** (`analytics_store_items`): `sum(qty_sold)`, `sum(gross_sales_paise)` and `sum(qty_refunded)` per
  `menu_item_id`, with the dish's current `menu_items.name`; the top 20 by portions (ties by name). The bottom list also
  holds the store's live dishes (`archived_at is null`) that sold nothing, at 0.
- **Hours** (`analytics_store_hours`): the 24 hours, `sum(orders)` each, and `avg_prep_minutes` as
  `sum(avg_prep_minutes * prep_orders) / sum(prep_orders)` over the days that have one: weighted by the orders each
  day's average measured (`prep_orders`: not pre-orders, not orders never marked READY). A row rolled up before that
  column existed has it null and weighs by its `orders` until its day is rebuilt.
- **A brand** (`analytics_brand_summary`): each branch's sums as above (any status, never the template), and the brand's
  total is the sum of its branches, all of them read (a page of 1000 at a time, past the Data API's row cap).

### Payouts

From the ledger ([PAYMENTS.md](PAYMENTS.md#the-ledger)), never the rollups: the store's `VENDOR_PAYABLE` account, by
the business day (`business_date(occurred_at, stores.timezone)`, the same 04:00 rollover as the summary) of each
transaction (`analytics_store_payouts`), and its balance now, credits less debits (`analytics_vendor_balance`). A store
whose account does not exist yet (made on its first posting) answers zeros.

| Column          | What it includes today                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `creditedPaise` | `ORDER_SETTLED` (a collected or expired order's money, less refunds, fees and commission) and `CANCELLATION_FEE` (the store's share of a kept fee, less commission) |
| `debitedPaise`  | nothing yet: payouts to stores wait on P5 gate G2, which adds the posting (`VENDOR_PAYABLE` debit, "vendor paid"); a reversal would debit it too                    |
| `balancePaise`  | every credit less every debit since the account was made: what the platform owes the store                                                                          |

Payments, refunds and gateway fees never touch `VENDOR_PAYABLE`: they move `GATEWAY_CLEARING`, `CUSTOMER_FUNDS`,
`REFUNDS_PAYABLE` and `GATEWAY_FEES`, and reach the store only through the settlement.

## Popularity bucket (public)

The first public figure derived from the rollups (P12). `store.service.listStores` sums `orders_collected` per listed
store from `analytics_store_daily` (`store_collected_counts`), over seven business dates (today by the UTC date and
the six before it), and `popularityBuckets` (`server/src/domain/discovery.ts`) turns the sums into 0–3: 0 under 10; the rest 1,
2 or 3 by the third they sit in among the stores at or above 10. Only the bucket leaves the server
([API.md](API.md#get-stores-storesstoreref-storesstorerefmenu-storesstorerefhours)).

## Rebuilding history

`pnpm run analytics:backfill -- --from 2026-01-01 [--to 2026-01-31]` (in `server/`) marks every café's days dirty;
the every-minute sweep rebuilds up to 200 a minute. `--to` defaults to today or the furthest pre-order day. It is safe
to repeat. Against production it needs `--production`, and the user runs it.
