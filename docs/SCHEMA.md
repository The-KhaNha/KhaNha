# Schema

The Postgres schema in the Supabase project, from `server/supabase/migrations/`. The ER diagram is in
[ARCHITECTURE.md](ARCHITECTURE.md#10-data-model). Who may read and call what is in [PERMISSIONS.md](PERMISSIONS.md).

- Generated TypeScript types: `server/src/types/database.ts` (`cd server && pnpm run db:types`, from the local
  database). `server/src/types/enums.ts` re-exports the enums from it.
- Money is paise in `bigint` columns named `…_paise` ([ADR-004](adr/004-rupees-and-paise.md)); the API sends whole
  rupees, converted only by `server/src/utils/money.ts`. While a rupee API field exists for a column, its paise column
  has a `check (… % 100 = 0)`, so the rupee field never rounds. The old whole-rupee `integer` columns (`price`,
  `total`, `unit_price`, `line_total`) were dropped by `20261109094725_money_paise_contract.sql` (P1 PR 16).
- Every table is in the `public` schema. `profiles.id` references Supabase's `auth.users`.
- Extensions: `pgmq` (queues, in its own `pgmq` schema) and `pg_cron` (schedules, in `cron`), both from
  `20261024181904_outbox.sql`. How the queues and schedules are used: [JOBS.md](JOBS.md).

## Migrations

Applied in file-name order. Once a migration is pushed to staging or production it is never edited; a change goes in
a new file (see [DEPLOYMENT.md](DEPLOYMENT.md#schema-changes)).

| File                                                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20260925120000_init.sql`                              | the three enums, the five tables, indexes, RLS and grants, the triggers and the three RPCs below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20260927094610_admin_settings_collected.sql`          | adds `user_role` value `ADMIN`; renames `order_status` value `COMPLETED` to `COLLECTED`; adds `public.site_settings` (RLS, revoked, `set_updated_at` trigger)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20260927222002_min_client_version.sql`                | adds `site_settings.min_client_version` (the 426 gate's minimum)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20260928180445_site_settings_config.sql`              | adds `site_settings.max_lines_per_order`, `order_poll_ms`, `orders_poll_ms`, `staff_board_poll_ms` (the configuration registry, [CONFIGURATION.md](CONFIGURATION.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20260928193552_order_idempotency_key.sql`             | adds `orders.idempotency_key` and its partial unique index; drops and recreates `place_order` with `p_idempotency_key` (a function's argument list is its identity, so a new parameter cannot use `create or replace`), reissuing its grants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `20261024181904_outbox.sql`                            | enables `pgmq` and `pg_cron`; adds `domain_events`, `event_subscriptions`, `emit_event` and `purge_domain_events`; creates the `q_notifications` queue, its `order.*` subscription and the nightly purge schedule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261024192953_queue_wrappers.sql`                    | adds `job_failures` and the five `queue_*` wrappers (the worker's only way into pgmq), granted to `service_role`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20261101131925_transitions_emit_events.sql`           | drops and recreates `place_order` and `update_order_status` with `p_actor` and `p_request_id` (defaulted), which emit their events; `update_order_status` locks the row, returns boolean and treats a repeat as a no-op; grants reissued                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20261101201251_audit_log.sql`                         | adds `actor_type`, the append-only `audit_log` (read-only to `service_role`) and `audit_row_change()` with its triggers on `site_settings`, `orders`, `profiles` and `menu_items`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261102101707_audit_log_id_indexes.sql`              | rebuilds the `audit_log` indexes to end in `id desc` (plus `(entity_type, id desc)`), the order `GET /api/admin/audit` pages in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `20261102110820_order_snapshots.sql`                   | adds the snapshots `order_items.image_url`, `order_items.category` and `orders.store_name`, backfilled from today's `menu_items` and `stores` (without touching `orders.updated_at`), then `not null`; `place_order` (same signature) writes them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261102110856_feature_flags.sql`                     | adds `feature_flags` (RLS, revoked, `set_updated_at` and `audit_row_change('feature_flag.changed', '*')` triggers, no rows); `audit_row_change()` takes `entity_id` from `key` when the row has no `id`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `20261102110929_session_activity.sql`                  | adds `session_activity`, `touch_session` and `purge_session_activity` (the server-side idle sign-out, ADR-011) and the nightly `purge-session-activity` schedule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20261102183749_client_error_sample_percent.sql`       | adds `site_settings.client_error_sample_percent` (the share of page loads that report their errors, [CONFIGURATION.md](CONFIGURATION.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20261102183832_money_paise.sql`                       | adds `menu_items.price_paise`, `orders.total_paise`, `order_items.unit_price_paise` and `line_total_paise` (`bigint`, backfilled ×100 without touching `orders.updated_at`, `not null`, `>= 0`, whole rupees); `place_order` (same signature) prices every line from `menu_items.price_paise`, refuses a line whose `unit_price_paise` is no longer the price (`PRICE_CHANGED`) and writes both units; `menu_items_audit` also watches `price_paise`; `menu_items_sync_price` keeps `price` and `price_paise` in step until PR 16                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261103172932_reserved_stock_on_order_items.sql`     | adds `order_items.reserved_quantity` (`check (reserved_quantity in (0, quantity))`), set to `quantity` for orders still `PLACED`, `PREPARING` or `READY`; `place_order` (same signature) records what each line reserved, by line number; `update_order_status` (same signature) gives back the sum of `reserved_quantity`, not of `quantity`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261103173300_profile_name_bounds.sql`               | adds `profile_name(text, text)` and `profile_phone(text)`; `handle_new_user` (same signature) passes the Auth metadata through them; cleans legacy rows, then adds the checks `profiles_name_length` and `profiles_phone_format`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20261109094725_money_paise_contract.sql`              | drops `menu_items.price`, `orders.total`, `order_items.unit_price` and `line_total`, and the `menu_items_sync_price` trigger and function first; `place_order` (same signature) stops writing the rupee columns; `menu_items_audit` watches `price_paise` and no longer `price`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `20261109122051_order_integrity.sql`                   | `place_order` (same signature, grants kept) reads `stores.is_open` `for share` before stock (`STORE_CLOSED`) and refuses an item with `is_available = false` in its pricing read (`ITEM_UNAVAILABLE`); `menu_items_price_paise_check` becomes `price_paise > 0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `20261111094853_brands_and_stores.sql`                 | adds `store_status`, `brands` (RLS, revoked) and the `stores` columns `brand_id`, `slug`, `status`, `timezone`, `area`, `address_line`, `contact_phone`, `created_at`, `updated_at`, backfilled (one `ACTIVE` brand per store, slugged after its name) and then `not null`; `set_updated_at` and audit triggers on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `20261112053921_store_settings_on_stores.sql`          | adds the four store settings columns (with checks) to `stores`, copies `staff_order_list_limit` from `site_settings` once without audit rows, and `stores_settings_audit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20261112063852_store_hours.sql`                       | adds `schedule_exception_kind`, `store_hours` and `store_schedule_exceptions` (RLS on, revoked, cascade from `stores`) with `store_hours_audit` and `store_schedule_exceptions_audit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261111123222_store_memberships.sql`                 | adds `store_role`, `store_memberships` (RLS, revoked) with its backfill of `STAFF` profiles into the oldest store and `store_memberships_audit`; redefines `audit_row_change()` to record inserts and deletes and the actor's `storeRole`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20261111132657_orders_store_index.sql`                | P2.3: adds `orders_store_id_status_created_at_idx` on `orders (store_id, status, created_at desc)`, for the store board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `20261112083000_store_invites.sql`                     | adds `store_invites` (RLS on, revoked; two CHECKs, `store_invites_open_email_key` and three more indexes) with `store_invites_audit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261112140000_multi_store_contract.sql`              | sets every `profiles.role = 'STAFF'` to `CUSTOMER` (audited as SYSTEM) and drops `site_settings.staff_order_list_limit`; the enum value stays, unused                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261112093000_accept_store_invite.sql`               | adds `accept_store_invite()` (`service_role` only): accepts an invite in one transaction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20261112120000_set_store_hours.sql`                   | adds `set_store_hours()` (`service_role` only) and drops `store_hours_audit`: one audit row and one event per saved week                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20261112130000_store_pause.sql`                       | adds the `stores` pause columns (`accepting_orders`, `paused_until`, `pause_reason`, `paused_by`, `stores_paused_by_idx`), `pause_store()` and `resume_store()` (`service_role` only), and re-creates `stores_audit` and `place_order` (same signature, grants kept)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261112144103_brand_template.sql`                    | adds `stores.is_template` (`stores_template_is_draft`, `stores_one_template_per_brand`), `brands.template_store_id`, `menu_items.template_item_id` and `archived_at`; `ensure_brand_template()` and `create_store_from_template()`; backfills a template for every brand (below [stores](#stores))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261112173552_store_publish.sql`                     | adds the checks `stores_name_length`, `stores_address_line_length` and `stores_contact_phone_format`; `stores_audit` also watches `tagline` and `description`; the trigger `stores_changed` (`stores_emit_changed()`, emits `store.changed`); `set_store_status()` (`service_role` only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20261112163716_menu_item_lifecycle.sql`               | adds the `diet_marker` enum, `menu_items.diet` and `image_variants`; `menu_items.image_url` and `order_items.image_url` become nullable; the menu item bounds as check constraints; `menu_items_archived_unavailable` (an archived item is switched off, so `place_order` refuses it as `ITEM_UNAVAILABLE`); `menu_items_audit` also fires on insert and watches `description`, `diet`, `archived_at`, `is_popular` and `sort_order`; `menu_items_emit_changed()` and its two statement triggers emit `menu.changed`; `ensure_brand_template` and `create_store_from_template` (same signatures) also copy `diet` and `image_variants`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `20261112183242_reorder_menu.sql`                      | adds `lock_store_menu()`, `reorder_menu()` and `set_menu_availability()` (`service_role` only): the menu editor's quick edits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261113085219_adjust_stock.sql`                      | adds `stock_reason`, `stock_movements` (RLS, revoked), `stores.staff_can_edit_stock` (also watched by `stores_settings_audit`) and `adjust_stock()` (`service_role` only): stock by hand, with its trail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20261113140540_push_template_items.sql`               | `push_template_items()` (`service_role` only): the template push                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20261113142425_store_readiness.sql`                   | `store_publish_missing()` (`service_role` only), the go-live checklist; `set_store_status` (same signature) reads it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261119151656_fake_gateway.sql`                      | adds `fake_gateway_orders` (RLS, revoked, `service_role` only), `fake_gateway_refund()` and `purge_fake_gateway_orders()` (`service_role` only), and schedules `purge-fake-gateway-orders` nightly: the fake payment provider (P5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261122083701_brand_invites.sql`                     | adds `brand_invites` (RLS on, revoked; two CHECKs, `brand_invites_open_key` and three more indexes) with `brand_invites_audit`, `create_brand()` and `create_brand_invite()` (P7.4a)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261122090158_accept_brand_invite.sql`               | adds `accept_brand_invite()` (`service_role` only): an invited owner accepts in one transaction (P7.4a PR 02)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261123073841_cancel_lock_order_and_event_clock.sql` | `update_order_status` locks a cancel's items in id order before the restock (no deadlock with `place_order`), and so do `reorder_menu`, `set_menu_availability`, `push_template_items`, `ensure_brand_template` and `move_bundled_photo` before their bulk updates; `domain_events.occurred_at` and `audit_log.occurred_at` default to `clock_timestamp()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261123074956_live_store_keeps_hours.sql`            | `set_store_hours` refuses an empty week at an `ACTIVE` store (`STORE_NOT_READY`, `missing: ['hours']`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `20261128204647_order_status_v2_values.sql`            | adds `order_status` values `PENDING_PAYMENT`, `AWAITING_ACCEPTANCE`, `REJECTED`, `EXPIRED`, `ABANDONED`, on their own (Postgres will not use a new value in the transaction that adds it); nothing writes them yet (P5 PR 02)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261130091824_ledger.sql`                            | adds `ledger_account_type`, the append-only `ledger_accounts`, `ledger_transactions`, `ledger_entries` (read-only to `service_role`; `ledger_append_only()` and four triggers), `post_journal()` (the only writer), `ledger_balances` (view), `ledger_integrity()` and `database_environment`; `reset_demo_orders()` now wipes the ledger and refuses an unmarked database (P5 PR 03)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261130143724_cancellation_policies.sql`             | adds `cancellation_policies` (versions per store, one active; read-only to `service_role`; `cancellation_policies_keep_versions()`, audited on insert), `site_settings.max_cancellation_fee_percent` and `set_cancellation_policy()` (the only writer); `create_store_from_template` (same signature) gives a new branch its template's active policy, and makes the template before reading it (a brand with no template no longer fails) (P5 PR 04)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261201083916_resolve_job_failure.sql`               | adds `resolve_job_failure(p_id, p_replay)`, the way to close a dead letter, replaying it first when asked (P8 PR 08b)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261201094709_checkout_holds.sql`                    | adds `orders.hold_expires_at`, `cancellation_policy_id`, `policy_snapshot`, the check `orders_pending_payment_has_hold`, `orders_cancellation_policy_id_idx`, `orders_hold_expires_at_idx` and `site_settings.hold_ttl_seconds`; `create_checkout()`, `abandon_checkout()`, `expire_holds()`, `run_order_deadlines()` and `purge_cron_history()` (`service_role` only, the last two not callable from the API); `place_order` (same signature, grants kept) becomes a wrapper over `create_checkout`; schedules `order-deadlines` and `purge-cron-history` (P5 PR 05)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261201115901_payments.sql`                          | adds the `payment_state` enum, `payments` (one per order; RLS on, `select` only for `service_role`; `payments_set_updated_at`) and `attach_payment()` (security definer); `abandon_checkout` refuses to release the key of an order with a payment; `reset_demo_orders()` also truncates `payments` (P5 PR 06)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `20261202122713_eta_settings.sql`                      | adds the six `stores.eta_*` columns (seeded from `prep_time_max_minutes`), the check `stores_eta_max_not_below_base` and `menu_items.prep_offset_minutes`; drops and recreates `place_order` with `p_promised_minutes`; `create_store_from_template`, `push_template_items` (new copies only) and `ensure_brand_template` carry the settings and offsets (P6 PR 1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261202150451_pickup.sql`                            | P6 PR 2: adds `store_token_counters` (RLS on, revoked, `service_role` may select, insert and update), `stores.token_prefix`, the `orders` columns `business_date`, `pickup_token`, `pickup_verified_at`, `pickup_method` and `pickup_failed_attempts`, the indexes `orders_store_day_token_idx` and `orders_store_ready_idx`, `business_date()`, `next_pickup_token()` and `collect_order()` (`service_role` only), replaces `place_order` (the order gets its business date and token as it becomes `PLACED`; `order.placed` carries `pickupToken`), and inserts the `pickup_qr` flag row (off, client-visible)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20261203044412_notifications.sql`                     | P6 PR 3: adds `notifications` and `push_subscriptions` (RLS on, revoked, `service_role` only), the indexes `notifications_user_created_idx`, `notifications_created_idx`, `notifications_store_idx` and `push_subscriptions_user_idx`, `create_notification()` and `purge_notifications()` (`service_role` only), the nightly `purge-notifications` schedule, and inserts the `notifications_push` flag row (off, client-visible)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261203085812_staff_commands.sql`                    | P6 PR 4: adds `reveal_customer_phone()` (security definer, `service_role` only): a store's order's phone, read and audited (`order.phone_revealed`) in one transaction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `20261204071929_pickup_token_three_digits.sql`         | replaces `next_pickup_token()`: a random three-digit token the day has not used at the store (four digits after 900 orders, five after 9,900) instead of `token_prefix` and a running count; `token_prefix` stays, unused                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20261204072606_store_photo_kept_by_sweep.sql`         | replaces `media_upload_shown()`: a `stores.image_url` (the store photo) keeps its upload from the nightly sweep, like a menu item or an order line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261213194210_bundled_photo_covers.sql`              | P3.3 PR 12b: `bundled_photo_refs()` is dropped and made again with a `store_rows` column; it and `bundled_photo_row_count()` also count `stores.image_url`, and `move_bundled_photo()` also repoints the store cover (grants re-applied, `service_role` only): the bundled photos can leave the client                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `20261215094613_optional_category.sql`                 | P7-B PR 01: `menu_items.category` and `order_items.category` drop `not null` (put back by `20261215110244_others_category.sql`); `menu_items_category_not_blank` and `order_items_category_not_blank` (`category is null or btrim(category) <> ''`) keep blank and null from being two kinds of "none". No function is re-created: `push_template_items` already compares with `is distinct from`, and `set_menu_availability` takes a named category only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261215110244_others_category.sql`                   | P7-B.1 revised: every null `category` becomes `'Others'`; both columns `not null` again; `menu_items.category` defaults to `'Others'` (`OTHERS_CATEGORY`, `menu-items.test.ts` keeps them equal)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20261216131356_prep_group_minutes.sql`                | P7-B PR 04: adds `stores.prep_group_minutes`; `stores_settings_audit` is recreated to watch it; `ensure_brand_template` and `create_store_from_template` (same signatures) copy it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261216144156_flag_descriptions.sql`                 | P7-B PR 04b: rewrites the three flags' descriptions for the admin's Feature switches; `updated_at` is left as it was                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261216150641_no_cancellation_fee.sql`               | P7-B PR 05: `site_settings.max_cancellation_fee_percent` and its default become 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261216164321_standard_cancel_minutes.sql`           | P7-B PR 05: adds `site_settings.standard_cancel_minutes` (1 by default), the Standard policy's free minutes after paying                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20261216174512_place_order_policy_snapshot.sql`       | P7-B PR 05b: drops and recreates `place_order` with `p_policy_snapshot` (defaulted null), stored on the order in the update that places it (`place_order` is dropped by `20261220100400_drop_place_order.sql`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `20261217073312_policy_page_settings.sql`              | P7-B PR 06: adds seven text settings to `site_settings`, empty by default: the grievance officer (name, designation, email, phone), the seller's legal name and address, the support email                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261217144408_private_media.sql`                     | P7-B PR 07b: adds `media_visibility`, `media_uploads.visibility` (tied to the key by a CHECK), `complaints.photo_upload_id` and `attach_complaint_photo()` (`service_role` only); replaces `media_upload_shown()`: a complaint keeps its photo until 90 days after it closed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `20261217115654_complaints.sql`                        | P7-B PR 07: adds `complaints` (audited, RLS on), `open_complaint`, `answer_complaint`, `escalate_complaints` (its own pg_cron job), two `site_settings` columns and the `complaint.*` subscription; `reset_demo_orders` wipes complaints too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `20261218142543_order_windows.sql`                     | P7-B PR 09: adds `order_windows`, `order_window_items`, `order_window_runs` (audited, RLS on, `service_role` only), `orders.window_run_id`, `site_settings.order_window_horizon_weeks`, `order_window_minute`, `order_window_instant`, `order_window_schedule`, `order_window_snapshot`, `fill_order_window_runs` (its own pg_cron job `fill-order-window-runs`), `save_order_window`, `change_order_window_run`, `delete_order_window` and the `order_windows` flag (off)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261221120000_announcements.sql`                     | P7-B PR 15: adds `announcements` (audited, RLS on, `service_role` only) with its live-slide cap `announcements_enforce_limit`, `site_settings.max_active_announcements` and `max_banner_slides`, replaces `media_upload_shown()` so a slide's photo stays, and the `announcements` flag (off)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261221120100_banner_auto.sql`                       | P7-B PR 16: adds `menu_items.created_at` (null for the items already there), `stores.banner_auto_off` (watched by `stores_settings_audit`, recreated), `site_settings.new_item_days`, `trending_window_minutes` and `trending_min_orders`, and `trending_items()` (`service_role` only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `20261221120200_announcements_on.sql`                  | P7-B PR 18: turns the `announcements` flag on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261220100100_refunds.sql`                           | P5 PR 07: adds the `refund_state` and `refund_reason` enums, `refunds` (RLS on, revoked, `select` for `service_role`; indexes `refunds_order_id_idx`, `refunds_payment_id_idx`, `refunds_open_idx`; trigger `refunds_set_updated_at`), and `request_refund()`, `begin_refund_attempt()`, `mark_refund_processed()`, `mark_refund_retry()` (`service_role` only). Subscribes `refund.processed` to `q_notifications`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261220100200_confirm_payment.sql`                   | P5 PR 08: adds the `acceptance_mode` enum; `orders.paid_at`, `acceptance_deadline`, `promised_ready_at`, `sla_deadline`, `commission_bps`; `site_settings.default_commission_bps`; `stores.commission_bps`, `acceptance_mode`, `acceptance_timeout_seconds`, `sla_buffer_minutes`; the flags `real_payments`, `acceptance_flow`, `cancellation_by_customer` (all off); `give_pickup_token()` (nobody), `confirm_payment()` and `mark_payment_failed()` (`service_role` only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `20261220100300_payment_events.sql`                    | P5 PR 10: adds `payment_events` (RLS on, revoked, `select` and `update` for `service_role`; index `payment_events_received_at_idx`), `record_payment_event()`, the `q_payments` queue (subscribed to `payment.webhook_received` and `refund.requested`), `purge_payment_events()` with the `purge-payment-events` schedule, and `reset_demo_orders()` now also truncates `refunds`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261220100400_drop_place_order.sql`                  | P5 PR 13: drops `place_order()`; every order now goes `create_checkout` → `confirm_payment`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `20261220100500_cancel_refunds.sql`                    | P5 PR 07–13 (the core of PR 16): adds `cancel_order()` (`service_role` only): a cancel refunds what is left of the order's payment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261220164500_acceptance.sql`                        | P5 PR 14 (P5.5): adds `orders.status_reason` (`^[A-Z_]{1,40}$`) and `status_note` (at most 200 characters), the partial index `orders_acceptance_deadline_idx`, `return_order_stock()` (internal: nobody may execute it), `accept_order()`, `reject_order()` and `expire_acceptance()` (`service_role` only), and the pg_cron job `acceptance-deadlines` (every minute, its own job: not a line in `run_order_deadlines`, see [accept_order, reject_order and expire_acceptance](#accept_order-reject_order-and-expire_acceptance))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261220170000_store_settings_audit_all.sql`          | `stores_settings_audit` re-created to watch every settings column: the six `eta_*` settings (missed since P6.1) and `acceptance_mode`, `acceptance_timeout_seconds`, `sla_buffer_minutes`; `store-settings.test.ts` holds it to every column the settings endpoint returns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261221050350_account_deletion.sql`                  | ROADMAP P9.4: adds `profiles.deleted_at`, `delete_own_account()` (`service_role` only), `q_accounts` and the `orders_refuse_deleted_account` trigger: self-service account deletion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261221051000_cancel_order_v2.sql`                   | P5 PR 16–17 (P5.8, P5.7): adds the 8-argument `cancel_order(p_order_id, p_expected_status, p_by, p_refund_percent, p_reason, p_note, p_actor, p_request_id)` (`service_role` only): the customer's and the store's cancel, the refund share, the cancellation fee and the stock (back only before `PREPARING`); the 5-argument one of `20261220100500` stays for the API deployed before this, and a later migration drops it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261221140000_whatsapp_numbers.sql`                  | P7-B PR 19: adds `stores.whatsapp_phone_number_id`, `whatsapp_number`, `whatsapp_status` (audited by `stores_whatsapp_audit`), `whatsapp_events` (RLS on, `service_role` only), `record_whatsapp_event()`, `purge_whatsapp_events()` (its own pg_cron job `purge-whatsapp-events`), the `q_whatsapp` queue and the `whatsapp.received` subscription                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261221140100_whatsapp_link.sql`                     | P7-B PR 20: adds `profiles.whatsapp_id`, `phone_verified_at`, `whatsapp_opt_in_at`, `whatsapp_link_codes` (RLS on, `service_role` only), `link_whatsapp()` and the `profiles_forget_whatsapp` trigger (account deletion clears the chat, its consent, the verified phone and the link code)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `20261221140200_whatsapp_updates.sql`                  | P7-B PR 21: adds `site_settings.whatsapp_monthly_template_cap`, `whatsapp_sends` (RLS on, `service_role` only), `claim_whatsapp_send()`, `release_whatsapp_send()`, the `p_whatsapp` argument of `create_notification()` (dropped and recreated, grants kept), the pg_cron job `purge-whatsapp-sends` and the `notifications_whatsapp` flag row (on, client-visible)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261221130000_email_verification.sql`                | adds `profiles.email_verified_at`; `mark_email_verified()` (`service_role` only); `handle_user_email_change()` now sets it and emits `account.email_changed`; `hook_before_user_created()` (`supabase_auth_admin` only); flags `verify_email_to_order` and `google_sign_in`: P15 parts 03 to 06                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `20261221160000_order_deadlines.sql`                   | P5 PR 18 (P5.9, P5.6): adds `orders.sla_breached_at`, `ready_at`, `pickup_deadline`, `settled_at`, `stores.pickup_window_minutes` (10–240, default 30), the partial indexes `orders_sla_deadline_idx` and `orders_pickup_deadline_idx`, `post_order_settled()`, `expire_order()`, `detect_sla_breaches()`, `expire_pickup_windows()` and `queue_send_delayed()` (`service_role` only), the pg_cron jobs `sla-breaches` and `pickup-windows`; re-creates `update_order_status` (READY records the window), `collect_order` (settles) and the 8-argument `cancel_order` (full `SLA_BREACH` refund after a breach); `stores_settings_audit` re-created to watch `pickup_window_minutes` (and `banner_auto_off`); `ensure_brand_template` and `create_store_from_template` re-created so a template and its branches carry `acceptance_mode`, `acceptance_timeout_seconds`, `sla_buffer_minutes` and `pickup_window_minutes`; adds `process_heartbeats`, `record_heartbeat()` and `processes_handle()`, which gate both new jobs on the worker and API that understand them (JOBS.md "Jobs that wait for their processes"), and narrows `queue_send_delayed` to pickup reminders |
| `20261223010000_settlement_catch_up.sql`               | `emit_recon_settlement(p_now, p_catch_up)` re-created: with `p_catch_up` (the default) it also emits `recon.settlement` for each of the three days before yesterday, so a night whose tick was fenced or missed is caught up; a replay by hand passes false                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `20261223090000_store_photo_audited.sql`               | Security scan F15: `stores_audit` also watches `image_url`, so a cover photo changed or removed through the profile editor writes its audit row                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `20261223090100_account_reclaim.sql`                   | Security scan F1, F4, F23, F26: `forget_unproved_ways_in(p_user_id)` (the password, the confirmed phone, `phone_verified_at`, the WhatsApp chat and its link codes, push subscriptions, a non-admin's authenticator factors and every session), called by `handle_google_identity` (re-created) and by the new `handle_inbox_code_proved` trigger on `auth.users.recovery_token` being cleared (an emailed reset or sign-in code accepted), each on the inbox's first proof; `email_code_checks` (RLS on, `service_role` only; written by `hold_email_code_check(p_user_id, p_code, p_seconds)`) names the code `POST /api/me/email/verified` is spending, by the hash Supabase Auth keeps for it, so the trigger steps aside for that code only                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20261223090200_whatsapp_link_proves_no_phone.sql`     | Security scan F12: `link_whatsapp` re-created without setting `phone_verified_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261223090300_phone_code_sends.sql`                  | Security scan F3, F8: `phone_code_sends` (RLS on, `service_role` only; the number kept as a sha256) and `claim_phone_code(p_user_id, p_phone, p_user_max, p_phone_max, p_daily_max, p_now)`, which counts the last day's sends and returns `OK`, `USER`, `PHONE` or `SITE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261223090400_end_idle_sessions.sql`                 | Security scan F14: `end_idle_sessions(p_idle, p_now)` ends every auth session idle past `p_idle` (by `session_activity.last_seen_at`, else by `created_at`), subscribes `sessions.sweep_due` to `q_accounts` and schedules `end-idle-sessions`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `20261223100000_whatsapp_chat_followups.sql`           | G4 follow-ups: adds `whatsapp_events.sent_at` (Meta's time for the message), re-creates `record_whatsapp_event()` with `p_sent_at`, and `hand_back_chats()` counts a staff reply still pending as the café's answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261223110000_break_fixes.sql`                       | /break before the release: `profiles.sessions_revoked_at`, stamped by `forget_unproved_ways_in` (re-created); `delete_own_account` (re-created) no longer counts a CREATED or PENDING payment of an ABANDONED order whose hold ended over 24 hours ago (the reconciler's `PAYMENT_LOOKBACK_HOURS`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261225080000_preorder_checkout.sql`                 | P7-B PR 11: adds `orders.pickup_from`, `pickup_until` (check `orders_pickup_window_check`), `order_items.note`, `stores.allow_order_notes` (watched by `stores_settings_audit`, re-created) and the index `orders_window_run_live_idx`; `create_checkout` re-created with `p_window_run_id`, `p_preorders_on` and `p_now`; `confirm_payment` re-created with a pre-order's branch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261225080100_order_window_batch.sql`                | P7-B PR 13: adds `site_settings.pickup_reminder_minutes`, the indexes `order_window_runs_to_close_idx` and `order_window_runs_to_remind_idx`, `close_order_window_runs()`, `remind_order_window_pickups()` and `transition_run_orders()`, the read aggregates `run_places_taken()`, `run_status_counts()` and `run_prep_list()` (`service_role` only, so no URL of run ids; `run_status_counts` answers a row per run and status, so the lane lists at most `RUNS_LISTED` runs to stay under the 1000-row cap), `update_order_status()` re-created with the pre-order cutoff check (and a pre-order made ready early keeps until its `pickup_until`), the `order_window.closed` subscription and the cron jobs `order-window-close` and `order-window-remind`                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261225090000_usuals.sql`                            | P7 PR 01: `site_settings.usuals_min_orders` and `usuals_half_life_days`; `user_top_items()` (`service_role` only); the flag `usuals` (off, `client_visible`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `20261224111156_audit_log_occurred_at_index.sql`       | `audit_log_occurred_at_idx` on `audit_log (occurred_at)`: the admin console's Audit log filters by date alone (`GET /api/admin/audit` `from`/`to`), which scanned the whole table; the 13-month retention purge (P9.5) deletes by the same column                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261224160000_flag_descriptions_plain.sql`           | rewrites all fourteen flags' descriptions in plain words for the admin's Feature switches (what people get, what stops when off, when it is safe to turn on); `updated_at` is left as it was                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `20261224161500_reclaim_forgets_contact_phone.sql`     | /break advisory: `forget_unproved_ways_in` (re-created, same signature and grants) also sets `profiles.phone` to null, the unproved contact number a squatter may have typed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `20261225100000_preorder_cancel.sql`                   | P7-B PR 14b: adds `order_window_runs.cancel_until`; re-creates `close_order_window_runs` (`closedAt` in its notice), `cancel_order` (the pre-order rule), `confirm_payment` (the run's lock first; a skipped run's payment refunded), `change_order_window_run` (skipping cancels the orders, moving moves them) and `rearm_order_window_run` (every move); subscribes `order.pickup_moved`; turns `order_windows` on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20261225110000_reviews.sql`                           | P7 PR 02: `site_settings.review_window_days`; `store_reviews` (audited), `item_ratings`, `rating_aggregates`, `review_blocked_words` (RLS on, `service_role` only); `submit_review()` and `recount_rating()`; `reset_demo_orders()` re-created to truncate the three rating tables too; `delete_own_account()` re-created to clear a deleted account's review comments and tags (the stars and thumbs stay, anonymous); the flag `reviews` (off, `client_visible`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261225120000_cart_handoffs.sql`                     | P7-B PR 26: adds `cart_handoffs` (RLS on, `service_role` only), `claim_cart_handoff()`, `link_whatsapp_from_order()`, `purge_cart_handoffs()` and its pg_cron job; drops `apply_chat_turn()` and creates it again with `p_handoff`; turns the `whatsapp_ordering` flag on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20261225120100_checkout_cutoff_clock.sql`             | P7-B follow-up: `create_checkout()` created again (same signature and grants) so a pre-order checkout that waited on its run's lock judges the run on the caller's time plus that wait (`p_now + (clock_timestamp() - now())`), not on its transaction's start: one that queued behind the close sweep past the cutoff is refused `ORDER_WINDOW_CLOSED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `20261225120200_analytics_rollups.sql`                 | P7 PR 06: `orders.accepted_at` (`accept_order` re-created); the analytics rollup tables, `analytics_dirty`, their rebuild and marking functions, the `orders_analytics_day_moved` trigger, the queue `q_analytics`, two pg_cron jobs; `reset_demo_orders` re-created                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20261226110000_preorder_run_moves.sql`                | P7-B closing /break: re-creates `change_order_window_run` (a change of the cutoff alone is no move) and `save_order_window` (an abandoned checkout or a run-out hold does not keep a run at its old times; their copied times follow, and a dropped day they alone hold is skipped)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261226120000_costs.sql`                             | P7 PR 13: `expense_category`; `menu_item_costs`, `modifier_option_costs`, `store_expenses` (audited; RLS on, `service_role` only); `set_item_cost()`, `set_option_cost()`, `add_expense()`, `delete_expense()`; `item_cost_on()`, `option_cost_on()`, `order_line_cost()`, `store_item_costs()`, `store_option_costs()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `20261226130000_review_reads.sql`                      | P7 PR 03: `site_settings.rating_min_count`, `rating_prior_mean`, `rating_prior_weight`; `store_reviews.reported_reason`, `reported_at`, `reported_by`, `moderated_reason`, `moderated_at`, `moderated_by` and the index `store_reviews_status_idx` (the admin queue); `report_review()` and `moderate_review()`; `queue_send_delayed()` re-created (same signature and grants) to take a `review.prompt` too; `submit_review()` re-created (same signature and grants) so an edit keeps a reported review `FLAGGED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261226140000_prep_list_note_groups.sql`             | drops `run_prep_list()` and creates it again (same grants) with `note_groups`, the notes grouped by trimmed text with quantities and pickup tokens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261226150000_analytics_reads.sql`                   | P7 PR 07: the analytics read functions `analytics_store_items`, `analytics_store_hours`, `analytics_store_payouts`, `analytics_vendor_balance` and `analytics_brand_summary` (stable, read-only; no table)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261227100000_phone_code_webhook_id.sql`             | P7-B closing /break: `phone_code_sends.webhook_id` (unique where set) and `claim_phone_code` created again with `p_webhook_id`, answering `REPEAT` for a Send SMS hook call it has already counted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261222120000_rename_signup_message.sql`             | The rename to KhaNha: `hook_before_user_created()` re-created so its 403 sign-up message names the KhaNha website ([hook_before_user_created](#hook_before_user_created))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20261222090000_phone_verification.sql`                | P15 parts 07 and 08: `profile_phone()` now gives a bare 10-digit number `+91`; the stored `profiles.phone` values get the same; `handle_phone_confirmed()` and its trigger `on_auth_user_phone_confirmed`; `forget_unproved_auth_phone()` and its trigger `profiles_forget_unproved_auth_phone`; `handle_google_identity()` redefined to clear a squatter's number too; the flag `verify_phone_to_order` (off, server-only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `20261222091000_reconciliation_queue.sql`              | P5 PR 20: `q_reconciliation`, `emit_recon_sweep()`, `requeue_refund`, the `recon-sweep` cron (gated on a reconciler's heartbeat); `process_heartbeats` accepts `reconciler`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `20261222091100_reconciliation.sql`                    | P5 PR 21: `recon_runs`, `recon_items`, `recon_exceptions`, `record_settlement`, `settle_unsettled_orders`, `record_unrefunded_orders`, the fake's `paid_at`/`fee_paise` (backfilled), `mark_refund_processed` with an actor, the `recon-settlement` cron                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20261222110000_late_gateway_fees.sql`                 | `post_late_gateway_fees`: the fee of a payment the nightly match found unconfirmed, posted once it is confirmed, and its exception closed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20261221150000_whatsapp_chats.sql`                    | P7-B PRs 22–24: adds `stores.support_whatsapp_number`, `whatsapp_inbox_enabled` (audited by `stores_chat_audit`), `whatsapp_events.sender_name`, `whatsapp_chats` (with `version` and its `whatsapp_chats_bump_version` trigger), `whatsapp_messages` (RLS on, `service_role` only), re-creates `record_whatsapp_event()` with `p_sender_name`, adds `hand_back_chats()` and `purge_whatsapp_messages()` (their own pg_cron jobs), and the `whatsapp_chat` flag, on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `20261221150100_whatsapp_ordering.sql`                 | P7-B PR 25: adds `whatsapp_chats.cart` and the `whatsapp_ordering` flag, off until the cart handoff (PR 26)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `20261113183803_bundled_photos.sql`                    | adds `bundled_photo_refs()`, `bundled_photo_row_count()` and `move_bundled_photo()` (`service_role` only): the bundled photos' move to the media store (P3.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261113174022_media_sweep.sql`                       | subscribes `media.sweep` to `q_media`, adds `media_upload_shown()` and `media_sweep_candidates()` (`service_role` only), the partial index `order_items_media_image_idx` and the nightly `media-sweep` schedule (P3.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `20261114092236_modifier_editing.sql`                  | `save_modifier_group()`, `archive_modifier_group()`, `set_item_modifier_groups()` (`service_role` only): the modifier editor (P3.2, PR 14)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261115095345_menu_item_cap.sql`                     | at most 500 live items per store: the `menu_items_enforce_cap` statement trigger (after insert; takes the store's `store_menu:<id>` advisory lock, then counts; raises `MENU_FULL`), the overflow of any store already past it archived (the public menu's order: the first 500 by `sort_order`, `id` stay); `push_template_items()` takes each branch's menu lock before its rows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20261114083650_modifier_copies.sql`                   | adds `modifier_groups.template_group_id` and `modifier_options.template_option_id` (lineage, one live copy each per branch) and `copy_template_modifiers()`; `create_store_from_template` and `push_template_items` (same signatures) copy an item's groups with it, and the push takes a `modifiers` field (P3.2, PR 13c)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261113195325_modifier_orders.sql`                   | adds `price_order_line()` and `order_item_modifiers.position`, and replaces `place_order` with `p_modifiers_enabled` (dropped and created again: a second overload would make named calls ambiguous) pricing each line with its modifiers and writing the snapshots (P3.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20261113185201_modifiers.sql`                         | adds `modifier_groups`, `modifier_options`, `menu_item_modifier_groups`, `order_item_modifiers` (RLS on, revoked; groups and options audited), `order_items.base_unit_price_paise`, the `modifiers` flag (off), and `reset_demo_orders()` truncating the snapshots too (P3.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `20261113170333_media_pipeline.sql`                    | creates the `q_media` queue, subscribes `media.uploaded` to it, and adds `finish_media_upload()` (`service_role` only): the image pipeline (P3.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20261113151317_media_uploads.sql`                     | adds `media_upload_status`, `media_uploads` (RLS, revoked) and `complete_media_upload()` (`service_role` only): photo uploads (P3.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## Enums

| Enum                  | Values                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_role`           | `CUSTOMER`, `STAFF`, `ADMIN`                                                                                                                                                                                                                                                                                                                                                                                  |
| `order_status`        | `PLACED`, `PREPARING`, `READY`, `COLLECTED`, `CANCELLED`, `PENDING_PAYMENT`, `AWAITING_ACCEPTANCE`, `REJECTED`, `EXPIRED`, `ABANDONED` (the last five are P5's: `confirm_payment` writes `PENDING_PAYMENT` → `PLACED` or `AWAITING_ACCEPTANCE` and `REJECTED`, `accept_order` and `reject_order` move an `AWAITING_ACCEPTANCE` order on, `abandon_checkout` writes `ABANDONED`; nothing writes `EXPIRED` yet) |
| `payment_status`      | `PENDING`, `PAID`                                                                                                                                                                                                                                                                                                                                                                                             |
| `payment_state`       | `CREATED`, `PENDING`, `PAID`, `FAILED`, `EXPIRED`, `PARTIALLY_REFUNDED`, `REFUNDED` (a payment's state: `CREATED` by `attach_payment`, `PAID` by `confirm_payment`, `FAILED` by `mark_payment_failed`, `PARTIALLY_REFUNDED` and `REFUNDED` by `mark_refund_processed`; `PENDING` and `EXPIRED` are not written yet)                                                                                           |
| `refund_state`        | `REQUESTED`, `PROCESSING`, `PROCESSED`, `MANUAL_REVIEW` (a failed attempt goes back to `REQUESTED` with its attempt counted; `MANUAL_REVIEW` is the last attempt given up)                                                                                                                                                                                                                                    |
| `refund_reason`       | `REJECTED_BY_STORE`, `ACCEPTANCE_TIMEOUT`, `STOCK_UNAVAILABLE`, `SLA_BREACH`, `STORE_CANCELLED`, `CUSTOMER_CANCELLED`, `LATE_PAYMENT` (no `LINE_UNAVAILABLE` or `ADMIN_ADJUSTMENT` yet)                                                                                                                                                                                                                       |
| `acceptance_mode`     | `AUTO`, `LIMITED_ITEMS`, `ALL` (`stores.acceptance_mode`: which paid orders the store must accept first; read by `confirm_payment`)                                                                                                                                                                                                                                                                           |
| `actor_type`          | `USER`, `WORKER`, `RECONCILER`, `WEBHOOK`, `SCHEDULER`, `SYSTEM`                                                                                                                                                                                                                                                                                                                                              |
| `store_status`        | `DRAFT`, `ACTIVE`, `SUSPENDED`, `ARCHIVED`                                                                                                                                                                                                                                                                                                                                                                    |
| `store_role`          | `MANAGER`, `STAFF`                                                                                                                                                                                                                                                                                                                                                                                            |
| `stock_reason`        | `MANUAL_SET`, `MANUAL_ADJUST`, `WASTE`                                                                                                                                                                                                                                                                                                                                                                        |
| `ledger_account_type` | `GATEWAY_CLEARING`, `CUSTOMER_FUNDS`, `VENDOR_PAYABLE`, `PLATFORM_REVENUE`, `GATEWAY_FEES`, `REFUNDS_PAYABLE` (the ledger's accounts, [PAYMENTS.md](PAYMENTS.md#the-ledger))                                                                                                                                                                                                                                  |
| `expense_category`    | `RENT`, `SALARIES`, `UTILITIES`, `INGREDIENTS`, `PACKAGING`, `MAINTENANCE`, `MARKETING`, `OTHER` (`store_expenses.category`)                                                                                                                                                                                                                                                                                  |

`ADMIN` was added with `alter type ... add value` (`20260927094610_admin_settings_collected.sql`); it is the
site-wide developer/operator role (the `/admin` dashboard), not a restaurant role — see
[PERMISSIONS.md](PERMISSIONS.md#roles). `COMPLETED` was renamed to `COLLECTED` with `alter type ... rename value` in
the same migration: the enum entry is relabelled in place, so existing rows read `COLLECTED` with no backfill, and no
other SQL object names the old literal. This was a breaking API change shipped together with the client
(see [API.md](API.md#routes)).

## Tables

### profiles

One row per Supabase Auth user, created by the `on_auth_user_created` trigger. The role lives here and nowhere else.
The two checks keep the API's name and phone bounds ([`profile_name`](#profile_name-and-profile_phone)) whichever way
the account was made. `phone` is null only on an account made before sign-up required one (or outside the API); its
next order fills it ([API.md](API.md#shared-field-rules)).

| Column                | Type        | Null | Default    | Constraints                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | ----------- | ---- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | uuid        | no   |            | primary key; references `auth.users (id)` on delete cascade                                                                                                                                                                                                                                                                                               |
| `name`                | text        | no   |            | `profiles_name_length`: 1 to 60 characters                                                                                                                                                                                                                                                                                                                |
| `email`               | text        | no   |            | unique; kept in sync by `on_auth_user_email_changed`                                                                                                                                                                                                                                                                                                      |
| `phone`               | text        | yes  |            | `profiles_phone_format`: null, or an optional `+` and 10 to 15 digits                                                                                                                                                                                                                                                                                     |
| `role`                | `user_role` | no   | `CUSTOMER` | `STAFF` is unused since P2 PR 16 (store roles are memberships)                                                                                                                                                                                                                                                                                            |
| `created_at`          | timestamptz | no   | `now()`    |                                                                                                                                                                                                                                                                                                                                                           |
| `whatsapp_id`         | text        | yes  |            | unique; at most 160 characters; the linked chat: Meta's business-scoped user id (`IN.…`) when it sends one, else the WhatsApp number. Set by `link_whatsapp`; moved from the number to the id the first time the chat arrives with one; never logged                                                                                                      |
| `phone_verified_at`   | timestamptz | yes  |            | set by `handle_phone_confirmed` when Supabase Auth confirms the number by a code (P15 part 07; a WhatsApp link set it until `20261223090200_whatsapp_link_proves_no_phone.sql`); cleared when `PATCH /api/me` changes the number, when the account is deleted (`profiles_forget_whatsapp`) and when the inbox is first proved (`forget_unproved_ways_in`) |
| `whatsapp_opt_in_at`  | timestamptz | yes  |            | order updates on WhatsApp: set by `link_whatsapp` and `PATCH /api/me/whatsapp`; cleared by `STOP`, the switch and unlinking                                                                                                                                                                                                                               |
| `deleted_at`          | timestamptz | yes  |            | set by [`delete_own_account`](#delete_own_account); `requireAuth` refuses such a profile                                                                                                                                                                                                                                                                  |
| `email_verified_at`   | timestamptz | yes  |            | set once the person proved the inbox (an emailed code, an email change, or Google; [`mark_email_verified`](#mark_email_verified)); null for every account made before P15 and until proved                                                                                                                                                                |
| `sessions_revoked_at` | timestamptz | yes  |            | when every session ended at once (`forget_unproved_ways_in`, a reclaim): `requireAuth` refuses every access token issued before that second (`20261223110000_break_fixes.sql`)                                                                                                                                                                            |

A deleted account keeps its row, because `orders.user_id` and `complaints.user_id` reference it with no `on delete`:
`name` becomes "Deleted customer", `email` a unique placeholder (then GoTrue's obfuscated address, through
`on_auth_user_email_changed`, when the auth user is soft-deleted) and `phone` null.

### brands

A brand is the business; it records its owner (ADR-001), who is treated as owner of every store of the brand. Created
through the seed, or by an admin through `create_brand` ([API.md](API.md#post-adminbrands)). Each brand points at its template store (`template_store_id`, below).

| Column              | Type           | Null | Default             | Notes                                                                                                          |
| ------------------- | -------------- | ---- | ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `id`                | uuid           | no   | `gen_random_uuid()` | primary key                                                                                                    |
| `name`              | text           | no   |                     | 2 to 80 characters                                                                                             |
| `slug`              | text           | no   |                     | unique; `^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$`                                                               |
| `description`       | text           | no   | `''`                |                                                                                                                |
| `logo_url`          | text           | yes  |                     |                                                                                                                |
| `owner_id`          | uuid           | yes  |                     | references `profiles (id)` on delete set null; indexed (`brands_owner_id_idx`)                                 |
| `status`            | `store_status` | no   | `DRAFT`             |                                                                                                                |
| `created_at`        | timestamptz    | no   | `now()`             |                                                                                                                |
| `updated_at`        | timestamptz    | no   | `now()`             | `brands_set_updated_at`                                                                                        |
| `template_store_id` | uuid           | yes  |                     | unique; references `stores (id)` on delete set null: the brand template (P3.1); set by `ensure_brand_template` |

### store_memberships

Who works at which store (ADR-001; `20261111123222_store_memberships.sql`). A row is a `STAFF` or `MANAGER` at one
store. The brand's owner has **no row**: `brands.owner_id` makes them OWNER of every store of the brand, so the last
owner cannot be removed by construction. What each role may do: [PERMISSIONS.md](PERMISSIONS.md#store-roles). The
memberships migration backfilled every `profiles.role = 'STAFF'` account as a `STAFF` member of the oldest store; `20261112140000_multi_store_contract.sql` then made those profiles `CUSTOMER`.

| Column       | Type         | Null | Default             | Notes                                                  |
| ------------ | ------------ | ---- | ------------------- | ------------------------------------------------------ |
| `id`         | uuid         | no   | `gen_random_uuid()` | primary key                                            |
| `user_id`    | uuid         | no   |                     | references `profiles (id)` on delete cascade           |
| `store_id`   | uuid         | no   |                     | references `stores (id)` on delete cascade; indexed    |
| `role`       | `store_role` | no   |                     |                                                        |
| `created_at` | timestamptz  | no   | `now()`             |                                                        |
| `created_by` | uuid         | yes  |                     | references `profiles (id)` on delete set null; indexed |

`unique (user_id, store_id)`: one role per person per store. Audited by `store_memberships_audit`
(`membership.changed`: `user_id`, `store_id`, `role`).

### store_invites

An open invitation to join a store's team (`20261112083000_store_invites.sql`). The API creates one with a random token
and keeps only the token's sha-256 (`token_hash`). `accept_store_invite` turns it into a `store_memberships` row.
Nothing but the API (secret key) reads or writes it. Who may invite and remove: [PERMISSIONS.md](PERMISSIONS.md#team-invites-and-removals).

| Column        | Type         | Null | Default             | Notes                                                                             |
| ------------- | ------------ | ---- | ------------------- | --------------------------------------------------------------------------------- |
| `id`          | uuid         | no   | `gen_random_uuid()` | primary key                                                                       |
| `store_id`    | uuid         | no   |                     | references `stores (id)` on delete cascade; indexed                               |
| `role`        | `store_role` | no   |                     |                                                                                   |
| `email`       | text         | no   |                     | the account that may accept it; CHECK `email = lower(email)` and 3–320 characters |
| `token_hash`  | text         | no   |                     | unique; never audited                                                             |
| `expires_at`  | timestamptz  | no   |                     | the API sets now + `INVITE_EXPIRY_DAYS` (7)                                       |
| `accepted_at` | timestamptz  | yes  |                     |                                                                                   |
| `accepted_by` | uuid         | yes  |                     | references `profiles (id)` on delete set null; indexed                            |
| `revoked_at`  | timestamptz  | yes  |                     |                                                                                   |
| `created_by`  | uuid         | yes  |                     | references `profiles (id)` on delete set null; indexed                            |
| `created_at`  | timestamptz  | no   | `now()`             |                                                                                   |

Table CHECKs: `expires_at > created_at`, and `accepted_at is null or revoked_at is null` (never both). The partial
unique index `store_invites_open_email_key` on `(store_id, email) where accepted_at is null and revoked_at is null`
allows one open invite per email per store, so a second is 409 `MEMBERSHIP_EXISTS`. An expired invite still counts as
open there, so the API revokes a store's expired invites for that email before it inserts. RLS is on and all privileges
are revoked from `anon` and `authenticated`. Audited by `store_invites_audit` (`invite.changed`: `role`, `email`,
`accepted_at`, `revoked_at`; never `token_hash`).

### brand_invites

An open invitation for a person to become a brand's owner (`20261122083701_brand_invites.sql`, P7.4a). The API creates one
with a random token and keeps only the token's sha-256 (`token_hash`), like `store_invites`. Nothing but the API
(secret key) reads or writes it. `accept_brand_invite` (below) turns an accepted invite into `brands.owner_id`. Who may
invite: [PERMISSIONS.md](PERMISSIONS.md#owner-invites).

| Column        | Type        | Null | Default             | Notes                                                                             |
| ------------- | ----------- | ---- | ------------------- | --------------------------------------------------------------------------------- |
| `id`          | uuid        | no   | `gen_random_uuid()` | primary key                                                                       |
| `brand_id`    | uuid        | no   |                     | references `brands (id)` on delete cascade; indexed                               |
| `email`       | text        | no   |                     | the account that may accept it; CHECK `email = lower(email)` and 3–320 characters |
| `token_hash`  | text        | no   |                     | unique; never audited                                                             |
| `expires_at`  | timestamptz | no   |                     | the API sets now + `INVITE_EXPIRY_DAYS` (7)                                       |
| `accepted_at` | timestamptz | yes  |                     |                                                                                   |
| `accepted_by` | uuid        | yes  |                     | references `profiles (id)` on delete set null; indexed                            |
| `revoked_at`  | timestamptz | yes  |                     |                                                                                   |
| `created_by`  | uuid        | yes  |                     | references `profiles (id)` on delete set null; indexed                            |
| `created_at`  | timestamptz | no   | `now()`             |                                                                                   |

Table CHECKs: `expires_at > created_at`, and `accepted_at is null or revoked_at is null` (never both). The partial
unique index `brand_invites_open_key` on `(brand_id) where accepted_at is null and revoked_at is null` allows one open
invite per brand. An expired invite still counts as open there, so `create_brand_invite` (below) closes the brand's
open invite before it inserts a new one, in the same transaction. RLS is on and all privileges are revoked from `anon` and `authenticated`. Audited by
`brand_invites_audit` (`brand_invite.changed`: `brand_id`, `email`, `accepted_at`, `revoked_at`; never `token_hash`).

### stores

Five rows in the demo seed: Campus Cafe, two branches of Brew Lane, and each brand's template (`DRAFT`, never public).

| Column                            | Type              | Null | Default             | Notes                                                                                                                                                                                                    |
| --------------------------------- | ----------------- | ---- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                              | uuid              | no   | `gen_random_uuid()` | primary key                                                                                                                                                                                              |
| `name`                            | text              | no   |                     |                                                                                                                                                                                                          |
| `brand_id`                        | uuid              | no   |                     | references `brands (id)`; indexed (`stores_brand_id_idx`)                                                                                                                                                |
| `slug`                            | text              | no   |                     | unique; same pattern as `brands.slug`                                                                                                                                                                    |
| `status`                          | `store_status`    | no   | `ACTIVE`            |                                                                                                                                                                                                          |
| `timezone`                        | text              | no   | `Asia/Kolkata`      |                                                                                                                                                                                                          |
| `area`                            | text              | yes  |                     | the neighbourhood a customer filters by                                                                                                                                                                  |
| `address_line`                    | text              | yes  |                     | `StoreDto.address`                                                                                                                                                                                       |
| `contact_phone`                   | text              | yes  |                     |                                                                                                                                                                                                          |
| `tagline`                         | text              | no   |                     |                                                                                                                                                                                                          |
| `description`                     | text              | no   |                     |                                                                                                                                                                                                          |
| `image_url`                       | text              | yes  |                     |                                                                                                                                                                                                          |
| `is_open`                         | boolean           | no   | `true`              | false makes `POST /checkout` return `STORE_CLOSED`                                                                                                                                                       |
| `prep_time_min_minutes`           | integer           | no   | `10`                |                                                                                                                                                                                                          |
| `prep_time_max_minutes`           | integer           | no   | `15`                | the fallback for `orders.estimated_ready_at` when `confirm_payment` gets no `p_promised_minutes`; the live wait is the `eta_*` settings below                                                            |
| `eta_base_minutes`                | integer           | no   | `15`                | the wait of an empty queue and one item; check 1–120; seeded from `prep_time_max_minutes` (P6 PR 1)                                                                                                      |
| `eta_extra_item_minutes`          | integer           | no   | `1`                 | check 0–10; added per further unit in the cart                                                                                                                                                           |
| `eta_parallel_orders`             | integer           | no   | `2`                 | check 1–20; orders ahead the kitchen makes at once                                                                                                                                                       |
| `eta_queue_minutes`               | integer           | no   | `3`                 | check 0–20; added per batch of `eta_parallel_orders` orders ahead                                                                                                                                        |
| `eta_buffer_minutes`              | integer           | no   | `3`                 | check 0–30; added to the estimate to make the promise (`high`)                                                                                                                                           |
| `eta_max_minutes`                 | integer           | no   | `90`                | check 10–240; the cap on a promise. Table check `stores_eta_max_not_below_base`: `eta_max_minutes >= eta_base_minutes`                                                                                   |
| `token_prefix`                    | text              | no   | `'A'`               | `check (token_prefix ~ '^[A-Z]{1,3}$')`: the letters before a pickup token (`A-017`) until 4 December 2026; unused since tokens became random numbers ([CONFIGURATION.md](CONFIGURATION.md))             |
| `commission_bps`                  | integer           | yes  |                     | `check (commission_bps between 0 and 5000)`; set by the operator, never by the store; null takes `site_settings.default_commission_bps` (P5 PR 08; not editable through the API yet)                     |
| `acceptance_mode`                 | `acceptance_mode` | no   | `LIMITED_ITEMS`     | which paid orders wait for the store to accept them (P5.5, off until the `acceptance_flow` flag; edited through `PATCH /api/stores/:storeId/settings`)                                                   |
| `acceptance_timeout_seconds`      | integer           | no   | `300`               | store setting; check 60–900: seconds the store has to accept (`orders.acceptance_deadline` = `paid_at` plus this)                                                                                        |
| `sla_buffer_minutes`              | integer           | no   | `10`                | store setting; check 0–60: grace after `promised_ready_at` before the promise counts as broken (`orders.sla_deadline`)                                                                                   |
| `max_quantity_per_item`           | integer           | no   | `10`                | store setting; check 1–50; most of one item per order                                                                                                                                                    |
| `low_stock_threshold`             | integer           | no   | `5`                 | store setting; check 0–50; "only N left" at or below it                                                                                                                                                  |
| `staff_order_list_limit`          | integer           | no   | `100`               | store setting; check 1–500; finished orders on the board                                                                                                                                                 |
| `last_order_minutes_before_close` | integer           | no   | `0`                 | store setting; check 0–240; stored only until P2 PR 06                                                                                                                                                   |
| `staff_can_edit_stock`            | boolean           | no   | `true`              | store setting; whether STAFF hold `stock.update` here; not copied to a new branch                                                                                                                        |
| `prep_group_minutes`              | integer           | no   | `5`                 | store setting; check 0–30; orders placed within it are lined up alike dishes together, 0 = oldest first (P7-B.8)                                                                                         |
| `banner_auto_off`                 | text[]            | no   | `'{}'`              | store setting; `stores_banner_auto_off_check`: only `CLOSING_SOON`, `OPEN_LATE`, `PREORDER`, `NEW`, `TRENDING`; the automatic banner slides this store switched off (P7-B.4); not copied to a new branch |
| `created_at`                      | timestamptz       | no   | `now()`             |                                                                                                                                                                                                          |
| `updated_at`                      | timestamptz       | no   | `now()`             | `stores_set_updated_at`                                                                                                                                                                                  |
| `accepting_orders`                | boolean           | no   | `true`              | false = paused; see `pause_store`                                                                                                                                                                        |
| `paused_until`                    | timestamptz       | yes  |                     | when the pause ends; null while paused = until resumed                                                                                                                                                   |
| `pause_reason`                    | text              | yes  |                     | check: at most 120 characters                                                                                                                                                                            |
| `paused_by`                       | uuid              | yes  |                     | FK `profiles(id)`, on delete set null; `stores_paused_by_idx`                                                                                                                                            |
| `is_template`                     | boolean           | no   | `false`             | the brand template; check `stores_template_is_draft`: a template is always `DRAFT`; one per brand (`stores_one_template_per_brand`, partial unique)                                                      |
| `whatsapp_phone_number_id`        | text              | yes  |                     | unique; 1 to 32 digits; Meta's id of the café's number, what the webhook names (P7-B.3a)                                                                                                                 |
| `whatsapp_number`                 | text              | yes  |                     | 10 to 15 digits with the country code; the `wa.me` link and `StoreDto.whatsapp`                                                                                                                          |
| `whatsapp_status`                 | text              | no   | `'OFF'`             | `OFF`, `PENDING` (being registered with Meta) or `LIVE`; `LIVE` needs both columns above (`stores_whatsapp_live_check`). Audited by `stores_whatsapp_audit` (`store_whatsapp.changed`)                   |
| `support_whatsapp_number`         | text              | yes  |                     | 10 to 15 digits; the café's own WhatsApp number, one a person answers (P7-B.3b, `store.profile`); the bot links it. Audited by `stores_chat_audit` (`store_chat.changed`)                                |
| `whatsapp_inbox_enabled`          | boolean           | no   | `true`              | "Message the café" may hand a chat to the staff inbox (`settings.edit`). Audited by `stores_chat_audit`                                                                                                  |
| `pickup_window_minutes`           | integer           | no   | `30`                | store setting; check 10–240: minutes a `READY` order waits at the counter (`orders.pickup_deadline` = `ready_at` plus this) before `expire_pickup_windows` expires it                                    |
| `allow_order_notes`               | boolean           | no   | `true`              | store setting: customers may add a note to an order and its lines (a pre-order also needs its window to allow one); added by `20261225080000_preorder_checkout.sql`                                      |

**Profile checks and publishing** (P3.1 PR 01b; `20261112173552_store_publish.sql`). `stores_name_length` (2–80
characters; 80 like `brands.name`, since a template takes its brand's name), `stores_address_line_length` (1–200) and
`stores_contact_phone_format` (`^\+?[0-9]{10,15}$`) mirror `LIMITS.store`. `stores_emit_changed()` (trigger
`stores_changed`, after update of `name`, `tagline`, `description`, `area`, `address_line`, `contact_phone`, `status`,
each row; no `EXECUTE` for anyone) emits `store.changed` (aggregate `store`, payload `{ fields, status }`: the changed
column names, sorted, never their values) when an update really changes one of them, so a profile edit, a publish, an
unpublish and an operator's status change in SQL each emit one, and a same-value write emits none.

`set_store_status(p_store_id, p_status, p_actor, p_request_id) returns text[]` (plpgsql, invoker, `service_role` only)
moves a store between `DRAFT` and `ACTIVE` under its row lock. Publishing returns what is missing among `address`
(non-blank `address_line`), `hours` (at least one `store_hours` row) and `menu` (at least one available, unarchived
item with `stock_quantity` null or above 0) and changes nothing when any is; otherwise it returns `{}`. The list comes
from `store_publish_missing(p_store_id)` (sql, stable, `service_role` only), which the manage screen also reads
(`GET /stores/:storeId/manage`), so the checklist an owner sees is the rule the publish applies. A store already
in `p_status` changes nothing and emits nothing.

The menu editor's quick edits each take `lock_store_menu(p_store_id)` (`NOT_FOUND` for a missing store, then a
transaction advisory lock on the store's menu), so two on one store run one after the other and never deadlock;
`create_checkout` takes no such lock, so each quick edit first locks the rows it changes in id order (`for no key
update`), the order `create_checkout` decrements them in: a quick edit and a placement of the same items wait for each
other in one direction only and cannot deadlock. Every function that updates many `menu_items` rows does the same
(`server/test/api/order-locks.test.ts` lists them and fails for a new one that does not). `reorder_menu(p_store_id, p_item_ids, p_actor, p_request_id)
returns void` sets each item's `sort_order` to its position in `p_item_ids` in one statement. The list must be every
unarchived item of the store, each once: an id that is not the store's item raises `NOT_FOUND`, any other mismatch
`VALIDATION_ERROR`, and nothing changes. `set_menu_availability(p_store_id, p_is_available, p_item_ids, p_category,
p_actor, p_request_id) returns integer` switches the listed items or a category's unarchived items on or off in one
statement and returns how many it covered; a list naming anything else, or a category with none, is `NOT_FOUND`. All
three are plpgsql, invoker, `service_role` only. `menu_items_changed_on_update` emits the one `menu.changed`; an edit
that changes nothing emits none.

`adjust_stock(p_store_id, p_menu_item_id, p_set, p_delta, p_untracked, p_reason, p_actor, p_request_id) returns
integer` changes one unarchived item's stock by exactly one of `p_set` (N available now), `p_delta` (±n) or
`p_untracked` (stop counting), anything else `VALIDATION_ERROR`. `p_reason` defaults to `MANUAL_SET` (set, untracked)
or `MANUAL_ADJUST`; `WASTE` must be a negative delta. It locks the item's row first, so it and `create_checkout`'s
conditional update queue on it: a delta that would go below zero raises `INSUFFICIENT_STOCK` (`detail`: `menuItemId`,
`name`, `available`), a delta on an untracked item `STOCK_UNTRACKED`, another store's or an archived item `NOT_FOUND`.
A real change writes one `stock_movements` row (the actor's id from `p_actor`) and emits one `menu.changed` itself
(the statement trigger ignores stock); a change that leaves the stock as it was writes and emits nothing. Returns the
stock afterwards (`null`: untracked). plpgsql, invoker, `service_role` only.

| Message                     | When                                                               |
| --------------------------- | ------------------------------------------------------------------ |
| `NOT_FOUND`                 | unknown store, or a template                                       |
| `INVALID_STATUS_TRANSITION` | the store is `SUSPENDED` or `ARCHIVED` (only an operator moves it) |
| `VALIDATION_ERROR`          | `p_status` is not `ACTIVE` or `DRAFT`                              |

**The brand template** (P3.1, ADR-001 as amended) is one store row per brand that is never public: `is_template`, kept
`DRAFT` by its check constraint, so the public reads and `create_checkout` already refuse it. Its menu and settings live in
the same tables as any store's. A new branch is a copy of it (`create_store_from_template`); each copied item keeps
`menu_items.template_item_id`. Hours are never copied. Only the brand's owner reaches a template, and only for settings,
its menu and the audit trail ([PERMISSIONS.md](PERMISSIONS.md#store-roles)).

`ensure_brand_template(p_brand_id, p_actor, p_request_id) returns uuid` (plpgsql, invoker, `service_role` only;
`20261112144103_brand_template.sql`) returns the brand's template, making it on the first call from the brand's oldest
store: the store row `<brand slug>-template` (with an 8-character suffix from the brand id when that slug is taken) with that store's settings, prep times and timezone, its unarchived items with no stock and available, and lineage set on that store's items. Other existing stores get none: lineage comes only from a real copy, never a guess by name. A brand with no store gets an empty template on the column defaults. It emits `store.created` (`{ brandId, isTemplate: true }`);
a repeat returns the same id and emits nothing; an unknown brand raises `NOT_FOUND`. The migration ran it for every
existing brand; the seed runs it after a brand's first store.

`create_store_from_template(p_brand_id, p_name, p_slug, p_area, p_address_line, p_actor, p_request_id) returns uuid`
(same kind) inserts a `DRAFT` store with the template's settings, prep times, timezone, tagline, description and
photo, copies the template's unarchived items with `template_item_id` set and their modifier groups
(`copy_template_modifiers`), and emits `store.created`
(`{ brandId, templateStoreId }`). It then gives the branch the template's active cancellation policy through
`set_cancellation_policy` (audited, `policy.changed`); a template with none leaves the branch on the default. It makes
the template first (`ensure_brand_template`) and reads it in a later statement, so a brand with no template yet gets
one. A taken slug fails the whole call (`23505`), leaving nothing behind. The seed opens each brand's later branches
with it.

`create_brand(p_name, p_slug, p_actor, p_request_id) returns uuid` (plpgsql, invoker, `service_role` only;
`20261122083701_brand_invites.sql`, P7.4a) inserts an `ACTIVE` brand with no owner, runs `ensure_brand_template` on it
(an empty template, so the owner can build the menu before the first branch) and emits `brand.created`
(`{ slug }`, no store) in one transaction. `brands_audit` fires on update only, so the creation is recorded by the event.
A taken slug, the brand's or the template store's, fails the whole call (`23505`), leaving nothing behind; the API
answers `SLUG_TAKEN` only for `brands_slug_key`. P0001 messages: none.

`create_brand_invite(p_brand_id, p_email, p_token_hash, p_expires_at, p_actor, p_request_id, p_now) returns
brand_invites` (plpgsql, invoker, `service_role` only; same migration) locks the brand row, refuses a missing brand
(`NOT_FOUND`) or one with an owner (`BRAND_HAS_OWNER`, P7.4a D4), closes the brand's open invite and inserts the new
one, in one transaction: two admins inviting at once both get a link and one stays open, and a closed old link always
comes with a working new one. The token itself never reaches SQL, only its hash. It emits `brand.owner_invited` (`brand_invite`, no store, `{ brandId }`) in the same transaction.

`push_template_items(p_brand_id, p_template_item_ids uuid[], p_store_ids uuid[], p_fields text[], p_actor, p_request_id)
returns integer` (same kind) is the template push (P3.1, D2). Every item must be a live item of the brand's template and
every store one of its live branches (`DRAFT` or `ACTIVE`; never the template), or it raises `NOT_FOUND` and nothing changes; fields are a
subset of `name`, `description`, `price`, `category`, `diet`, `photo` (`image_url` and `image_variants`) and
`modifiers` (the item's groups, `copy_template_modifiers`), else
`VALIDATION_ERROR`. A branch's live copy, found by `template_item_id` (a renamed copy still matches), gets the chosen
fields; a branch with no live copy gets a whole new one at the end of its menu, untracked. Stock, availability, sort
order and popularity of an existing copy are never touched, and a copy that already matches in every chosen field is
not written. The template is read from `brands.template_store_id`, and its chosen items are locked (`for update`): a
second push of the same items waits, then sees the copies made here (no duplicates), and an archive of one waits too. The update and the insert are one statement each, so
`menu_items_emit_changed` emits one `menu.changed` per changed store and every audit row carries the push's request
id. A new copy always takes its item's modifier groups (a whole item), reusing the branch's group copies as they
are. With `modifiers`, every chosen copy's groups are made to match, and a store whose modifiers changed with no item row changing gets its own `menu.changed`. Returns the
distinct copies changed or created (0 for a push that changed nothing, which leaves no event and no audit row).

Since `20261202122713_eta_settings.sql` (P6 PR 1), `create_store_from_template` copies the template's six `eta_*`
settings into the new branch and every item's `prep_offset_minutes`; `ensure_brand_template` copies them from the
source store into the template. `prep_group_minutes` is copied by both too (`20261216131356_prep_group_minutes.sql`).
`push_template_items` gives a new copy the template item's `prep_offset_minutes`; an
existing copy keeps its own (the offset is not one of the pushable fields).

`copy_template_modifiers(p_copy_item_ids uuid[], p_sync boolean) returns uuid[]` (plpgsql, invoker, revoked; called
by the two above) gives the given branch copies their template items' modifiers: each live template group the branch
has no live copy of is copied with its live options (found by `template_group_id` / `template_option_id`, never by
name), and each copy offers its template item's groups in the template's order. With `p_sync` (a push with
`modifiers`) the branch's existing copies are also made to match: overwritten (name, bounds, deltas, default, order;
an option's `is_available` stays the branch's own), missing options added, an option the template archived archived,
a group the item no longer offers unlinked. Without it, a group copy the branch already has is reused as it is: it is
shared with the branch's other items, which nobody chose to push. A group of the branch's own (no lineage) is never
touched. It locks the template groups (`for update`, in id order) so two pushes sharing a group make one copy. Returns
the copies in each store whose modifiers changed (per store: a group copy is shared by the branch's items).

The store settings are edited through `PATCH /api/stores/:storeId/settings` ([API.md](API.md#patch-storesstoreidsettings)); their bounds are
the check constraints (`stores_<column>_check`), mirrored by `STORE_SETTING_BOUNDS`. A new store takes the constant defaults
(no insert trigger); the migration copied each existing store's `staff_order_list_limit` from `site_settings` once, writing no audit rows.
Audited by `stores_settings_audit` (`store_settings.changed`), apart from `stores_audit`.

A pause is `accepting_orders = false` and `paused_until` in the future or null; it is derived, so a pause whose
`paused_until` has passed no longer refuses orders and nothing has to clear it. `pause_store(p_store_id, p_until default
null, p_reason default null, p_actor, p_request_id, p_now default now())` (plpgsql, invoker, `service_role` only) sets
the columns and `paused_by` (the actor's id) and emits `store.paused` (`{ pausedUntil }`; the reason stays out of the
event); a `p_until` not after `p_now` raises `VALIDATION_ERROR`, an unknown store `NOT_FOUND`; the same pause again
(same end and reason) returns false and emits nothing. `resume_store(p_store_id, p_actor, p_request_id, p_now default
now())` (same kind) clears the four columns and emits `store.resumed` (`{}`); a store not paused returns false, and a
pause that already ran out is cleared without an event. Both return a boolean (changed).

### store_hours

Weekly opening intervals of a store, several a day. `day_of_week` is ISO (1 = Monday); `closes_at` before `opens_at`
means the interval runs past midnight into the next day; `opens_at <> closes_at` and both are before 24:00 (checks).
Index `(store_id, day_of_week)`. No rows means "open all day": the manual `stores.is_open` switch decides. Written only by
`set_store_hours(p_store_id, p_hours, p_actor, p_request_id)` (security definer, `service_role` only): it replaces the week in
one transaction, refuses overlapping intervals (overnight and Sunday-into-Monday included) with `P0001`
`VALIDATION_ERROR`, refuses an empty week at an `ACTIVE` store with `P0001` `STORE_NOT_READY` (detail `{ missing: ['hours'] }`; a store with no hours reads open around the clock), writes one `store_hours.changed` audit row (`changes.week` = `[old, new]`) and emits
`store.hours_changed`; an unchanged week returns false and writes neither. The per-row audit trigger is dropped.

### store_schedule_exceptions

Date ranges (`starts_on` to `ends_on`, store-local dates) that replace the week: `kind` `CLOSED` (no times) or
`SPECIAL_HOURS` (both times, same checks as `store_hours`), with a `label` of 2 to 60 characters ("Diwali"). A `CLOSED`
exception beats `SPECIAL_HOURS` on the same day. Index `(store_id, ends_on, starts_on)`. The rule that reads both is
[ARCHITECTURE.md](ARCHITECTURE.md#44-the-open-state).

### menu_items

| Column                | Type          | Null | Default             | Constraints                                                                                                                                                                                                                                   |
| --------------------- | ------------- | ---- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | uuid          | no   | `gen_random_uuid()` | primary key                                                                                                                                                                                                                                   |
| `store_id`            | uuid          | no   |                     | references `stores (id)`                                                                                                                                                                                                                      |
| `category`            | text          | no   | `'Others'`          | 1–40 characters (`menu_items_category_length`); never blank (`menu_items_category_not_blank`). An item saved without one is filed under "Others" (`OTHERS_CATEGORY`), an ordinary category                                                    |
| `name`                | text          | no   |                     | 2–80 characters (`menu_items_name_length`); not unique within a store                                                                                                                                                                         |
| `description`         | text          | no   |                     | at most 300 characters (`menu_items_description_length`)                                                                                                                                                                                      |
| `price_paise`         | bigint        | no   |                     | `> 0` (`menu_items_price_paise_check`), `<= 10000000` (`menu_items_price_paise_max`), `% 100 = 0`; the price in paise                                                                                                                         |
| `image_url`           | text          | yes  |                     | `null`: no photo yet                                                                                                                                                                                                                          |
| `image_variants`      | jsonb         | yes  |                     | `{ "400": url, "900": url }`, written by the image pipeline (P3 PR 10)                                                                                                                                                                        |
| `diet`                | `diet_marker` | yes  |                     | `VEG`, `NON_VEG` or `EGG`; `null`: not marked                                                                                                                                                                                                 |
| `is_available`        | boolean       | no   | `true`              |                                                                                                                                                                                                                                               |
| `is_popular`          | boolean       | no   | `false`             |                                                                                                                                                                                                                                               |
| `sort_order`          | integer       | no   | `0`                 |                                                                                                                                                                                                                                               |
| `stock_quantity`      | integer       | yes  |                     | `check (stock_quantity >= 0)`; `null` = not tracked                                                                                                                                                                                           |
| `prep_offset_minutes` | integer       | no   | `0`                 | `check (between 0 and 60)`; extra minutes this item adds to a cart's wait (the slowest line counts; P6 PR 1)                                                                                                                                  |
| `template_item_id`    | uuid          | yes  |                     | references `menu_items (id)` on delete set null; the template item it was copied from; `menu_items_template_item_id_idx`                                                                                                                      |
| `archived_at`         | timestamptz   | yes  |                     | set by `DELETE /api/stores/:storeId/menu-items/:itemId`; off the public menu and never copied; `menu_items_archived_unavailable` keeps it switched off                                                                                        |
| `created_at`          | timestamptz   | yes  | `now()`             | when the item was added; the banner's "New on the menu" slide reads it. Null for the items that existed before `20261221120100_banner_auto.sql` (and the seed's), so they never count as new; a branch's copies get the time they were copied |

`stock_quantity` is decremented by `create_checkout` and restored when an order is cancelled, by what the order's lines
reserved (`order_items.reserved_quantity`), not by what they ordered. It is restored in full even past
`menuItem.stockMax` (`docs/CONFIGURATION.md`): the cap checks what a person types in `adjust_stock`, not stock
coming back, so a cancel is never refused or trimmed for it.
Any other change goes through `adjust_stock` (below), which writes a `stock_movements` row.

### stock_movements

Every stock change made by hand (P3.4, P3.5), written only by `adjust_stock`. Sales and cancels are not here: an
order's lines record what they reserved. RLS enabled, no policies, revoked from `anon` and `authenticated`.

| Column               | Type         | Null | Default             | Notes                                                                 |
| -------------------- | ------------ | ---- | ------------------- | --------------------------------------------------------------------- |
| `id`                 | bigint       | no   | identity            | primary key                                                           |
| `store_id`           | uuid         | no   |                     | references `stores (id)`                                              |
| `menu_item_id`       | uuid         | no   |                     | references `menu_items (id)`                                          |
| `delta`              | integer      | yes  |                     | units added (negative: removed); `null` when tracking starts or stops |
| `resulting_quantity` | integer      | yes  |                     | the stock after the change; `null` = no longer tracked                |
| `reason`             | stock_reason | no   |                     | `MANUAL_SET`, `MANUAL_ADJUST` or `WASTE`                              |
| `actor_id`           | uuid         | yes  |                     | references `profiles (id)` on delete set null; who made it            |
| `created_at`         | timestamptz  | no   | `clock_timestamp()` | when the row is written (it may wait on the item lock)                |

### Bundled photos (`migrate:media`)

`bundled_photo_refs() returns table (store_id, image_url, menu_rows, order_rows, store_rows)` (sql, stable, invoker,
`service_role` only): every (store, `/images/…` path) a menu item, an order line (by its order's store) or a store's
cover (`stores.image_url`) still shows, with how many rows of each (the Data API returns at most 1000 of them a call,
so `migrate:media` reads it again until a pass moves nothing). `bundled_photo_row_count() returns bigint`: the menu
item, order line and store rows still on `/images/`, which `--check` reports. `move_bundled_photo(p_store_id, p_from,
p_to, p_variants, p_actor, p_request_id) returns integer` (plpgsql, invoker, `service_role` only): in one transaction
it repoints that store's `stores.image_url` (the cover, URL only: a store has no variants column, so a cover keeps its
widest variant like an uploaded one, and the client derives the 400w file from it), its `menu_items` (`image_url`, `image_variants`, audited with the caller as
actor) and its `order_items.image_url` snapshots from `p_from` (`/images/…`) to `p_to` (`/media/…`). The store row is
locked first, then the menu items in id order, the order `create_checkout` takes them in. It returns the cover, items and
lines changed (a repeat changes none); a null argument or any other shape is `VALIDATION_ERROR`. The seed photos'
files live in `server/scripts/seed-photos`.
[DEPLOYMENT.md](DEPLOYMENT.md#moving-the-bundled-photos-to-media).

### media_uploads

One row per photo a store's manager or owner uploads (P3.3). The API makes the row and the storage key
(`original_key`, `stores/<store id>/uploads/<upload id>.<jpg|png|webp>`, unique), never the client. `status` is
`PENDING` (started), `UPLOADED` (the bytes are in storage at the declared size), then `PROCESSED` or `FAILED` (the image
pipeline fills `variants`, an array of `{ width, height, key }`, or `failure`, and `processed_at`). `content_type` is `image/jpeg`, `image/png` or
`image/webp`, `byte_size` 1 to 8 MB (CHECK constraints, mirrored by `MEDIA_UPLOAD`). `created_by` →
`profiles` on delete set null. Indexes `(status, created_at)` and `(store_id, created_at desc)`. RLS on, revoked from
`anon` and `authenticated`; read and written only by `media.service.ts` (`TABLE_OWNERS`).

`visibility` (`PUBLIC` by default) says who may fetch the bytes, and a CHECK ties it to the key: `PRIVATE` exactly when
`original_key` starts with `private/`. A private upload is a customer's photo for one complaint
(`private/<complaint id>/uploads/<upload id>.<ext>`, `store_id` the order's store); A second CHECK refuses a private upload's variants anywhere else. CloudFront and `/media` serve `stores/` only,
and every read or write for a store asks for `PUBLIC`, so a manager can neither see one nor put it on the menu.

`complete_media_upload(p_store_id, p_upload_id, p_actor, p_request_id) returns boolean` (plpgsql, invoker,
`service_role` only) moves one of the store's uploads from `PENDING` to `UPLOADED` under its row lock and emits
`media.uploaded` (`{ key, contentType, byteSize }`); another store's or an unknown one is `NOT_FOUND`; one already past
`PENDING` changes nothing, emits nothing and returns false.

`finish_media_upload(p_upload_id, p_status, p_variants, p_failure, p_actor, p_request_id) returns boolean` (plpgsql,
invoker, `service_role` only; the worker's `media.service.finishUpload`, actor `{ type: 'WORKER' }`) moves an
`UPLOADED` upload to `PROCESSED` with `variants` (a JSON array) or to `FAILED` with `failure` (cut to 500 characters),
sets `processed_at`, and emits `media.processed` (`{ variants }`) or `media.failed` (`{ failure }`); any other status
or a missing variants array or reason is `VALIDATION_ERROR`, an unknown upload `NOT_FOUND`, and an upload not
`UPLOADED` changes nothing, emits nothing and returns false.

`media_upload_shown(p_upload_id) returns boolean` (sql, stable, invoker, `service_role` only): whether a
`menu_items` row (`image_url` or `image_variants`), an `order_items.image_url` or a `stores.image_url` (the store photo,
since `20261204072606_store_photo_kept_by_sweep.sql`) or a banner slide that is not deleted (`announcements.image_url`, since
`20261221120000_announcements.sql`) shows one of the upload's variants; the
sweep's test, and its re-check just before it removes anything.

`media_sweep_candidates(p_now default now(), p_limit default 50) returns table (upload_id, original_key, remove_keys)`
(sql, stable, invoker, `service_role` only; the worker's nightly sweep, [JOBS.md](JOBS.md#media-events)): the uploads
the sweep may delete, oldest first, and for each the variant keys no upload that stays lists. An upload is a
candidate only when `media_upload_shown` is false, 24 hours after it was started (a public processed one: after it was processed); the partial index `order_items_media_image_idx` (`image_url like '/media/%'`) keeps the order check cheap.

### orders

| Column                   | Type             | Null | Default             | Constraints                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ---------------- | ---- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | uuid             | no   | `gen_random_uuid()` | primary key                                                                                                                                                                                                                                                                                                                                                    |
| `order_number`           | integer          | no   | identity            | `generated always as identity (start with 1001)`, unique                                                                                                                                                                                                                                                                                                       |
| `user_id`                | uuid             | no   |                     | references `profiles (id)`                                                                                                                                                                                                                                                                                                                                     |
| `store_id`               | uuid             | no   |                     | references `stores (id)`                                                                                                                                                                                                                                                                                                                                       |
| `store_name`             | text             | no   |                     | snapshot of `stores.name` at order time                                                                                                                                                                                                                                                                                                                        |
| `customer_name`          | text             | no   |                     |                                                                                                                                                                                                                                                                                                                                                                |
| `customer_phone`         | text             | yes  |                     |                                                                                                                                                                                                                                                                                                                                                                |
| `note`                   | text             | yes  |                     |                                                                                                                                                                                                                                                                                                                                                                |
| `total_paise`            | bigint           | no   |                     | computed in `create_checkout`; `>= 0`, `% 100 = 0`                                                                                                                                                                                                                                                                                                             |
| `payment_status`         | `payment_status` | no   | `PENDING`           |                                                                                                                                                                                                                                                                                                                                                                |
| `status`                 | `order_status`   | no   | `PLACED`            |                                                                                                                                                                                                                                                                                                                                                                |
| `estimated_ready_at`     | timestamptz      | no   |                     |                                                                                                                                                                                                                                                                                                                                                                |
| `created_at`             | timestamptz      | no   | `now()`             |                                                                                                                                                                                                                                                                                                                                                                |
| `updated_at`             | timestamptz      | no   | `now()`             | set on every update by `orders_set_updated_at`                                                                                                                                                                                                                                                                                                                 |
| `idempotency_key`        | uuid             | yes  |                     | the client's per-attempt key; unique per `user_id` when set ([API.md](API.md#the-cart-the-order-fields-of-post-checkout-and-checkoutquote))                                                                                                                                                                                                                    |
| `hold_expires_at`        | timestamptz      | yes  |                     | when the checkout's hold on stock ends ([PAYMENTS.md](PAYMENTS.md#holds)); set while `PENDING_PAYMENT`, cleared when the order is `PLACED`; `check (status <> 'PENDING_PAYMENT' or hold_expires_at is not null)` (`orders_pending_payment_has_hold`)                                                                                                           |
| `cancellation_policy_id` | uuid             | yes  |                     | references `cancellation_policies (id)`, indexed: the version in force at checkout; null before P5 and from the old route                                                                                                                                                                                                                                      |
| `policy_snapshot`        | jsonb            | yes  |                     | `check (policy_snapshot is null or jsonb_typeof(policy_snapshot) = 'object')`: the policy as the customer was shown it at checkout, the site's maximum fee applied; every cancellation is judged by it ([PAYMENTS.md](PAYMENTS.md#cancellation-policies)). Null before P5, and from the old route (`place_order`, dropped in P5 PR 13) before `20261216174512` |
| `business_date`          | date             | yes  |                     | the store-local date the order was placed on, rolling over at 04:00 (`business_date()`); set by `confirm_payment` (through `give_pickup_token`); null until the order is paid, and for an order placed before pickup tokens                                                                                                                                    |
| `pickup_token`           | text             | yes  |                     | the day's token for the store (`482`; `A-017` before 4 December 2026), from `next_pickup_token()`; public (counter screen). Unique with `store_id` and `business_date` (`orders_store_day_token_idx`). The 6-digit code is never stored: the API derives it from `PICKUP_CODE_SECRET` and the order id                                                         |
| `pickup_verified_at`     | timestamptz      | yes  |                     | when `collect_order` collected the order                                                                                                                                                                                                                                                                                                                       |
| `pickup_method`          | text             | yes  |                     | `check (pickup_method in ('QR', 'CODE', 'MANUAL'))`: how the hand-over was verified; `MANUAL` is the status route and a check by name and token                                                                                                                                                                                                                |
| `pickup_failed_attempts` | smallint         | no   | `0`                 | `check (>= 0)`: wrong codes counted by `collect_order`; at 5 the order is locked to everything but `MANUAL`                                                                                                                                                                                                                                                    |
| `window_run_id`          | uuid             | yes  |                     | references `order_window_runs (id)`, indexed (`orders_window_run_idx`, partial): the pre-order run the order was placed for; set by `create_checkout` (P7-B PR 11); added by `20261218142543_order_windows.sql`                                                                                                                                                |
| `pickup_from`            | timestamptz      | yes  |                     | the run's pickup start, copied at checkout; `orders_pickup_window_check`: null together with `window_run_id` and `pickup_until`, else before `pickup_until`                                                                                                                                                                                                    |
| `pickup_until`           | timestamptz      | yes  |                     | the run's pickup end, copied at checkout                                                                                                                                                                                                                                                                                                                       |
| `paid_at`                | timestamptz      | yes  |                     | when `confirm_payment` marked the payment paid                                                                                                                                                                                                                                                                                                                 |
| `acceptance_deadline`    | timestamptz      | yes  |                     | until when the store may accept an `AWAITING_ACCEPTANCE` order (set by `confirm_payment` when the store must accept: `paid_at` plus `acceptance_timeout_seconds`; kept after the order is accepted or rejected)                                                                                                                                                |
| `promised_ready_at`      | timestamptz      | yes  |                     | the promise made when the payment landed: confirmation time plus the cart's ETA (`p_promised_minutes`, 1–600) or `prep_time_max_minutes`; `estimated_ready_at` takes the same value                                                                                                                                                                            |
| `status_reason`          | text             | yes  |                     | `check (status_reason ~ '^[A-Z_]{1,40}$')`: why the order ended where it did; a rejection's or a store cancel's reason (`OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING`, `OTHER`; `ACCEPTANCE_TIMEOUT` for a time-out), or `CUSTOMER_CANCELLED`; set by `reject_order` and `cancel_order`                                                                                |
| `status_note`            | text             | yes  |                     | `check (char_length(status_note) <= 200)`: the store's own words with a rejection, trimmed; null when empty                                                                                                                                                                                                                                                    |
| `sla_deadline`           | timestamptz      | yes  |                     | `promised_ready_at` plus `stores.sla_buffer_minutes`: when the promise counts as broken                                                                                                                                                                                                                                                                        |
| `sla_breached_at`        | timestamptz      | yes  |                     | when `detect_sla_breaches` found the order still `PLACED` or `PREPARING` past `sla_deadline` (once; null: never late): the customer may then cancel for a full refund                                                                                                                                                                                          |
| `ready_at`               | timestamptz      | yes  |                     | when `update_order_status` moved the order to `READY` (null before, and for an order made ready before this was recorded)                                                                                                                                                                                                                                      |
| `pickup_deadline`        | timestamptz      | yes  |                     | `ready_at` plus `stores.pickup_window_minutes`: when `expire_pickup_windows` expires the order                                                                                                                                                                                                                                                                 |
| `settled_at`             | timestamptz      | yes  |                     | when `post_order_settled` moved the store's share, once, at `COLLECTED` or `EXPIRED`; stamped for an order with no money too                                                                                                                                                                                                                                   |
| `commission_bps`         | integer          | yes  |                     | `check (commission_bps between 0 and 5000)`: the platform's share as it was when the customer paid (`stores.commission_bps`, else `site_settings.default_commission_bps`); a later change never reaches a paid order                                                                                                                                           |
| `accepted_at`            | timestamptz      | yes  |                     | when `accept_order` accepted the order; null when it never waited for acceptance                                                                                                                                                                                                                                                                               |

### Modifiers (P3.2)

Item options ("Size", "Milk", "Extra cheese +₹20"), scoped to a store like its menu, money in paise. Pricing with them is
`domain/pricing.ts` (and `create_checkout` from PR 13b); editing is PR 14. RLS on and revoked from `anon` and
`authenticated` on all four tables.

- **`modifier_groups`**: `id`, `store_id` → `stores`, `name` (1–40), `min_select` (0–20, 0 = optional), `max_select`
  (1–20), `min_select ≤ max_select`, `sort_order`, `archived_at`, `created_at`, `template_group_id` → `modifier_groups`
  on delete set null (a branch's copy: the template group it came from; one live copy per store,
  `modifier_groups_template_copy_idx`; `modifier_groups_template_group_idx`). Index `(store_id)`. Audited
  (`modifier_group.changed`: name, min/max, archived).
- **`modifier_options`**: `id`, `group_id` → `modifier_groups` on delete cascade, `name` (1–40), `price_delta_paise`
  (whole rupees, −₹10000 to ₹10000; a line still never goes below zero), `is_default` (applied when the group is
  required and nothing is chosen), `is_available`, `sort_order`, `archived_at`, `template_option_id` →
  `modifier_options` on delete set null (one live copy per group, `modifier_options_template_copy_idx`; `modifier_options_template_option_idx`). Index
  `(group_id)`. Audited
  (`modifier_option.changed`; no store on the audit row: the group's).
- **`menu_item_modifier_groups`**: (`menu_item_id` → `menu_items`, `group_id` → `modifier_groups`, both on delete
  cascade) primary key, `sort_order`. Index `(group_id)`. Both sides are one store's: the functions that write links
  (PR 14) and copy them (13c) ensure it. Not audited (no id for an audit row); its writes emit `menu.changed`.
- **Editing** (PR 14): `save_modifier_group(p_store_id, p_name, p_min_select, p_max_select, p_options jsonb,
p_max_groups, p_group_id default null, p_actor, p_request_id) returns uuid` creates or overwrites a live group with
  its whole option list (an entry with an id updates that live option of the group, any other id is `NOT_FOUND`; one
  without is new; a live option left out is archived), locking the store row on create so the `p_max_groups` cap holds;
  it refuses with `VALIDATION_ERROR` (detail `reason`: `groups`, `options` when `min_select` exceeds the available
  options, `defaults` when more are default than `max_select`). `archive_modifier_group(p_store_id, p_group_id, …)`
  archives (a repeat is a no-op; another store's is `NOT_FOUND`). `set_item_modifier_groups(p_store_id, p_item_id,
p_group_ids uuid[], …) returns boolean` locks the item, requires each group to be a live group of the same store
  (else `NOT_FOUND`), and sets the links in order; false when already so. Each emits one `menu.changed`
  (`{ groupIds }` or `{ itemIds }`) only when something changed.
- **`order_item_modifiers`**: what an order line was made with, as it was then: `order_item_id` → `order_items` on
  delete cascade, `modifier_option_id` → `modifier_options` on delete set null, `group_name`, `option_name`,
  `price_delta_paise`, `position` (the order `price_order_line` applied them in; PR 13b). Indexes `(order_item_id)`, `(modifier_option_id)`.
- **`order_items.base_unit_price_paise`** (bigint, ≥ 0, null on older lines): the item's own price on a line whose
  `unit_price_paise` includes modifiers. **`order_items.requested_modifier_option_ids`** (uuid[], sorted, default
  `{}`; PR 13b): the options the request named for the line, without the defaults `create_checkout` applied, which a
  retry with the same idempotency key must name again.

### order_items

| Column              | Type    | Null | Default             | Constraints                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------- | ---- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | uuid    | no   | `gen_random_uuid()` | primary key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `order_id`          | uuid    | no   |                     | references `orders (id)` on delete cascade                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `line_number`       | integer | no   |                     | position in the cart; `unique (order_id, line_number)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `menu_item_id`      | uuid    | no   |                     | references `menu_items (id)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `name`              | text    | no   |                     | snapshot at order time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `unit_price_paise`  | bigint  | no   |                     | snapshot of `menu_items.price_paise`; `>= 0`, `% 100 = 0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `quantity`          | integer | no   |                     | `check (quantity > 0)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `line_total_paise`  | bigint  | no   |                     | `unit_price_paise * quantity`; `>= 0`, `% 100 = 0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `image_url`         | text    | yes  |                     | snapshot of `menu_items.image_url` at order time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `category`          | text    | no   |                     | snapshot at order time (never blank, `order_items_category_not_blank`); for analytics (P7.1), not sent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `reserved_quantity` | integer | no   | none                | what `create_checkout` took from stock for this line: `quantity`, or `0` for an item without a stock count; `check (reserved_quantity in (0, quantity))`. With the 8-argument `cancel_order`, a cancel before `PREPARING` returns exactly this (through `return_order_stock`, which also sets it to 0); a cancelled `PREPARING` order keeps it, because its food was used. The retained 5-argument overload (through `update_order_status`) restores stock even from `PREPARING` and does not zero it. No default: an insert from a `create_checkout` that predates the column fails and rolls back its stock change instead of recording 0 |
| `note`              | text    | yes  |                     | `check (char_length(note) between 1 and 200)`: the customer's note on this line (P7-B.5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Foreign keys without an `on delete` clause (`menu_items.store_id`, `orders.user_id`, `orders.store_id`,
`order_items.menu_item_id`) block deleting a row that is still referenced. `pnpm run seed` wipes orders first for that
reason.

### site_settings

Added by `20260927094610_admin_settings_collected.sql`. A singleton: `id` is always `true`, so the primary key caps
the table at one row (the migration seeds it with `insert ... values (true)`). Edited only from the admin dashboard
(`GET`/`PATCH /api/admin/settings`, see [API.md](API.md#get-adminsettings)); read on every `GET /api/orders`
(`order.service.listOrders`) and by the public `GET /api/config` (`config.service`), which carries the poll intervals,
the minimum client version and `client_error_sample_percent` to anonymous clients: never add a private column here.

| Column                          | Type         | Null | Default   | Constraints                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------ | ---- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                            | boolean      | no   | `true`    | primary key; `check (id)` — only `true` can ever be stored                                                                                                                                                                                                                    |
| `customer_order_history_limit`  | integer      | no   | `20`      | `check (customer_order_history_limit between 1 and 200)`                                                                                                                                                                                                                      |
| `min_client_version`            | text         | no   | `'0.0.0'` | `check (min_client_version ~ '^\d+\.\d+\.\d+$')`; the oldest client the API serves (older: 426 `CLIENT_OUTDATED`); added by `20260927222002_min_client_version.sql`                                                                                                           |
| `max_lines_per_order`           | integer      | no   | `30`      | `check (max_lines_per_order between 1 and 100)`; most lines one order may have; added by `20260928180445_site_settings_config.sql`                                                                                                                                            |
| `order_poll_ms`                 | integer      | no   | `4000`    | `check (order_poll_ms between 2000 and 60000)`; how often an open order's page polls                                                                                                                                                                                          |
| `orders_poll_ms`                | integer      | no   | `8000`    | `check (orders_poll_ms between 2000 and 60000)`; how often the customer's order list polls                                                                                                                                                                                    |
| `staff_board_poll_ms`           | integer      | no   | `4000`    | `check (staff_board_poll_ms between 2000 and 60000)`; how often the staff board polls                                                                                                                                                                                         |
| `client_error_sample_percent`   | integer      | no   | `100`     | `check (client_error_sample_percent between 0 and 100)`; the share of page loads whose errors the client reports; added by `20261102183749_client_error_sample_percent.sql`                                                                                                   |
| `max_cancellation_fee_percent`  | integer      | no   | `0`       | `check (max_cancellation_fee_percent between 0 and 100)`; the highest fee a cancellation policy may keep ([PAYMENTS.md](PAYMENTS.md#cancellation-policies)); added by `20261130143724_cancellation_policies.sql`, lowered from 50 by `20261216150641_no_cancellation_fee.sql` |
| `standard_cancel_minutes`       | integer      | no   | `1`       | `check (standard_cancel_minutes between 1 and 60)`; the Standard policy's free minutes after paying ([PAYMENTS.md](PAYMENTS.md#cancellation-policies)); added by `20261216164321_standard_cancel_minutes.sql`                                                                 |
| `grievance_officer_name`        | text         | no   | `''`      | at most 80 characters; the grievance officer's name, public on `/policies`; added by `20261217073312_policy_page_settings.sql`                                                                                                                                                |
| `grievance_officer_designation` | text         | no   | `''`      | at most 80 characters; their role, public on `/policies`; added by `20261217073312_policy_page_settings.sql`                                                                                                                                                                  |
| `grievance_officer_email`       | text         | no   | `''`      | at most 254 characters; where complaints go, public on `/policies`; added by `20261217073312_policy_page_settings.sql`                                                                                                                                                        |
| `grievance_officer_phone`       | text         | no   | `''`      | at most 30 characters; their phone, public on `/policies`; added by `20261217073312_policy_page_settings.sql`                                                                                                                                                                 |
| `seller_legal_name`             | text         | no   | `''`      | at most 120 characters; the registered name of the business, public on `/policies`; added by `20261217073312_policy_page_settings.sql`                                                                                                                                        |
| `seller_address`                | text         | no   | `''`      | at most 300 characters; its registered address, public on `/policies`; added by `20261217073312_policy_page_settings.sql`                                                                                                                                                     |
| `support_email`                 | text         | no   | `''`      | at most 254 characters; questions that are not complaints, public on `/policies`; added by `20261217073312_policy_page_settings.sql`                                                                                                                                          |
| `default_commission_bps`        | integer      | no   | `0`       | `check (default_commission_bps between 0 and 5000)`; the commission in basis points a store without its own is charged; added by `20261220100200_confirm_payment.sql`                                                                                                         |
| `hold_ttl_seconds`              | integer      | no   | `600`     | `check (hold_ttl_seconds between 120 and 1800)`; how long a checkout holds its stock while the customer pays ([PAYMENTS.md](PAYMENTS.md#holds)); added by `20261201094709_checkout_holds.sql`                                                                                 |
| `complaint_window_hours`        | integer      | no   | `24`      | `check (complaint_window_hours between 1 and 168)`; how long after collection an order may be reported to its store; added by `20261217115654_complaints.sql`                                                                                                                 |
| `complaint_review_limit`        | integer      | no   | `2`       | `check (complaint_review_limit between 0 and 20)`; more upheld complaints than this in 30 days send a customer's next ones to an admin; added by `20261217115654_complaints.sql`                                                                                              |
| `review_window_days`            | integer      | no   | `7`       | `check (review_window_days between 1 and 30)`; how many days after collection (`pickup_verified_at`) an order may be rated; added by `20261225110000_reviews.sql`                                                                                                             |
| `rating_min_count`              | integer      | no   | `5`       | `check (rating_min_count between 1 and 100)`; published ratings a café or a dish needs before its score is shown; added by `20261226130000_review_reads.sql`                                                                                                                  |
| `rating_prior_mean`             | numeric(3,2) | no   | `4.00`    | `check (rating_prior_mean between 1 and 5)`; the score a café's stars lean towards (`server/src/domain/ratings.ts`); added by `20261226130000_review_reads.sql`                                                                                                               |
| `rating_prior_weight`           | integer      | no   | `10`      | `check (rating_prior_weight between 0 and 1000)`; how many ratings of `rating_prior_mean` the stars count as; added by `20261226130000_review_reads.sql`                                                                                                                      |
| `order_window_horizon_weeks`    | integer      | no   | `4`       | `check (order_window_horizon_weeks between 1 and 12)`; how many weeks ahead each pre-order's runs are made; added by `20261218142543_order_windows.sql`                                                                                                                       |
| `pickup_reminder_minutes`       | integer      | no   | `30`      | `check (pickup_reminder_minutes between 5 and 240)`; minutes before a pre-order's pickup its customers are reminded; added by `20261225080100_order_window_batch.sql`                                                                                                         |
| `whatsapp_monthly_template_cap` | integer      | no   | `0`       | `check (whatsapp_monthly_template_cap between 0 and 1000000)`; WhatsApp order updates a UTC calendar month, all cafés together; 0 sends none; added by `20261221140200_whatsapp_updates.sql`                                                                                  |
| `max_active_announcements`      | integer      | no   | `3`       | `check (between 1 and 10)`; most posted banner slides a store (or the platform) has live or scheduled at once; enforced by `announcements_enforce_limit`; added by `20261221120000_announcements.sql`                                                                         |
| `max_banner_slides`             | integer      | no   | `5`       | `check (between 1 and 8)`; most slides one banner shows, automatic and posted together; added by `20261221120000_announcements.sql`                                                                                                                                           |
| `new_item_days`                 | integer      | no   | `7`       | `check (between 1 and 30)`; how long an item counts as new on the banner; added by `20261221120100_banner_auto.sql`                                                                                                                                                           |
| `usuals_min_orders`             | integer      | no   | `2`       | `check (between 1 and 10)`; separate orders before an item is a usual; added by `20261225090000_usuals.sql`                                                                                                                                                                   |
| `usuals_half_life_days`         | integer      | no   | `30`      | `check (between 7 and 180)`; the days over which an old order fades from the usuals' ranking; same migration                                                                                                                                                                  |
| `trending_window_minutes`       | integer      | no   | `120`     | `check (between 30 and 720)`; how far back the trending slide counts orders; added by `20261221120100_banner_auto.sql`                                                                                                                                                        |
| `trending_min_orders`           | integer      | no   | `5`       | `check (between 2 and 100)`; fewest orders in that window for an item to trend; added by `20261221120100_banner_auto.sql`                                                                                                                                                     |
| `updated_at`                    | timestamptz  | no   | `now()`   | set on every update by `site_settings_set_updated_at`                                                                                                                                                                                                                         |
| `updated_by`                    | uuid         | yes  |           | references `profiles (id)` on delete **set null** — never cascade: deleting the admin who last saved must never delete the settings row                                                                                                                                       |

Every column but `id` and `updated_*` is editable. The per-item quantity cap (`MAX_QUANTITY_PER_ITEM = 10` in
`server/src/schemas/order.schema.ts`) is a fixed constant, not a site setting (see [API.md](API.md#the-cart-the-order-fields-of-post-checkout-and-checkoutquote)).

### domain_events

The outbox's event log, written only by `emit_event` and kept 30 days (`purge_domain_events`). See
[JOBS.md](JOBS.md#the-outbox).

| Column           | Type        | Null | Default             | Notes                                                |
| ---------------- | ----------- | ---- | ------------------- | ---------------------------------------------------- |
| `id`             | uuid        | no   | `gen_random_uuid()` | primary key; the message's `eventId`                 |
| `type`           | text        | no   |                     | `order.ready`; the family is the part before the dot |
| `aggregate_type` | text        | no   |                     | `order`                                              |
| `aggregate_id`   | uuid        | no   |                     | no foreign key: it may name a row of any table       |
| `store_id`       | uuid        | yes  |                     | references `stores (id)`                             |
| `payload`        | jsonb       | no   |                     | ids and statuses only, never an amount               |
| `actor`          | jsonb       | yes  |                     | `{ type, id }` of who caused it                      |
| `request_id`     | text        | yes  |                     | the API request that caused it                       |
| `occurred_at`    | timestamptz | no   | `clock_timestamp()` |                                                      |

### event_subscriptions

Which queues get which events: `event_type` is an exact type (`order.ready`) or a family (`order.*`). Primary key
`(event_type, queue_name)`. Rows are added by the migration that creates their queue. Payments adds `refund.processed` →
`q_notifications`, and `payment.webhook_received` and `refund.requested` → `q_payments` ([JOBS.md](JOBS.md)).
Pre-orders add `order_window.closed` and `order.pickup_moved` → `q_notifications`.

### job_failures

Dead letters, written by `queue_dead_letter` (`20261024192953_queue_wrappers.sql`) and closed by `resolve_job_failure`.

| Column        | Type        | Null | Default  | Notes                                                                 |
| ------------- | ----------- | ---- | -------- | --------------------------------------------------------------------- |
| `id`          | bigint      | no   | identity | primary key                                                           |
| `queue_name`  | text        | no   |          |                                                                       |
| `message`     | jsonb       | no   |          | the queue message as it was read                                      |
| `attempts`    | integer     | no   |          | reads before it was given up                                          |
| `last_error`  | text        | no   |          |                                                                       |
| `failed_at`   | timestamptz | no   | `now()`  |                                                                       |
| `resolved_at` | timestamptz | yes  |          | set by `resolve_job_failure` when the operator gives their profile id |
| `resolved_by` | uuid        | yes  |          | references `profiles (id)` on delete set null                         |

### audit_log

Who changed what: the business record, kept 13 months (the retention job is P9.5). Written only by
`audit_row_change()`, never by the API; append-only (see [Row-level security and grants](#row-level-security-and-grants)).
No foreign keys: deleting a profile must not touch its rows. Read by admins through [`GET /api/admin/audit`](API.md#get-adminaudit), keyset-paged on `id`. The P9.5
retention purge needs a sanctioned way past the append-only triggers, never a dropped trigger. `site_settings` is
audited with `*`, so it never holds a secret: every column it gains is copied here for 13 months.

| Column        | Type         | Null | Default             | Notes                                                                                                                                        |
| ------------- | ------------ | ---- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | bigint       | no   | identity            | primary key                                                                                                                                  |
| `occurred_at` | timestamptz  | no   | `clock_timestamp()` | when the row is written (not the transaction's start, which a transition waiting on a lock would carry)                                      |
| `actor_type`  | `actor_type` | no   |                     | `USER` for a signed-in caller, `SYSTEM` for the SQL editor, the seed, a migration                                                            |
| `actor_id`    | uuid         | yes  |                     | `profiles.id` for `USER`                                                                                                                     |
| `actor_role`  | text         | yes  |                     | the actor's role at the time                                                                                                                 |
| `store_id`    | uuid         | yes  |                     | the row's `store_id`, or a `stores` row's own `id`                                                                                           |
| `action`      | text         | no   |                     | `site_settings.changed`, `order.status_changed`, `order.phone_revealed`, `profile.role_changed`, `menu_item.changed`, `feature_flag.changed` |
| `entity_type` | text         | no   |                     | the action's first part: `site_settings`, `order`, `profile`, `menu_item`, `feature_flag`, `invite`                                          |
| `entity_id`   | text         | no   |                     | the row's `id` as text (`true` for `site_settings`), or its `key` for `feature_flags`                                                        |
| `changes`     | jsonb        | yes  |                     | `{ column: [old, new] }`, the watched columns that changed                                                                                   |
| `reason`      | text         | yes  |                     | unused until a transition takes a reason                                                                                                     |
| `request_id`  | text         | yes  |                     | the API request behind it                                                                                                                    |

### feature_flags

Added by `20261102110856_feature_flags.sql`. One row per flag, evaluated by the API (`flags.service.isEnabled`) and
read through the server read cache. Each flag ships in the migration of the phase that uses it (`real_payments` (not `client_visible`), `acceptance_flow` and `cancellation_by_customer` (`client_visible`), all off: `20261220100200_confirm_payment.sql`; `pickup_qr`: `20261202150451_pickup.sql`, off, `client_visible`; `notifications_push`: `20261203044412_notifications.sql`, off, `client_visible`; `order_windows`: `20261218142543_order_windows.sql`, off, `client_visible`, turned on by `20261225100000_preorder_cancel.sql`; `announcements`: `20261221120000_announcements.sql`, off, not `client_visible`, turned on by `20261221120200_announcements_on.sql`). Flipped
by an admin through [`PATCH /api/admin/flags/:key`](API.md#patch-adminflagskey); every change is audited with `*`.

| Column           | Type        | Null | Default | Constraints                                                                                                                                             |
| ---------------- | ----------- | ---- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`            | text        | no   |         | primary key; `check (key ~ '^[a-z][a-z0-9_]{2,63}$')`                                                                                                   |
| `description`    | text        | no   |         | what the flag turns on                                                                                                                                  |
| `enabled`        | boolean     | no   | `false` | off means off for everyone, whatever the rules                                                                                                          |
| `client_visible` | boolean     | no   | `false` | served to the client through `GET /api/config` (P1 PR 14)                                                                                               |
| `rules`          | jsonb       | no   | `'{}'`  | `{ storeIds?, roles?, percent? }`, each optional; a rule that does not parse (`flagRulesSchema`, strict) turns the flag off, logged once per cache load |
| `updated_at`     | timestamptz | no   | `now()` | set on every update by `feature_flags_set_updated_at`                                                                                                   |
| `updated_by`     | uuid        | yes  |         | references `profiles (id)` on delete set null; the admin who last flipped it                                                                            |

P15 adds `verify_email_to_order` (off, server-only) and `google_sign_in` (off, `client_visible`), both in
`20261221130000_email_verification.sql`, and `verify_phone_to_order` (off, server-only) in
`20261222090000_phone_verification.sql`; when to turn them on: [CONFIGURATION.md](CONFIGURATION.md#feature-flags).

Evaluation, in order: `enabled`; then `storeIds` (the caller's store must be listed); then `roles`; then `percent`, a
stable share of signed-in users (`sha256(key + ':' + userId)`, first four bytes, mod 100; no user is never in it). No
index on `updated_by`: nothing filters on it, and the whole table is read at once.

### session_activity

When each sign-in was last used, for the server-side idle sign-out ([PERMISSIONS.md](PERMISSIONS.md#session-lifetime)).
One row per Supabase Auth session, written only by `touch_session`; a row is purged nightly once its `auth.sessions` row is gone.

| Column         | Type        | Null | Default | Notes                                                       |
| -------------- | ----------- | ---- | ------- | ----------------------------------------------------------- |
| `session_id`   | uuid        | no   |         | primary key; the access token's `session_id` claim          |
| `user_id`      | uuid        | no   |         | references `profiles (id)` on delete cascade                |
| `last_seen_at` | timestamptz | no   |         | the last recorded use (at most every 5 min per API process) |

### notifications

Added by `20261203044412_notifications.sql` (P6 PR 3). One row per notification per user: the in-app inbox
([`GET /api/me/notifications`](API.md#notifications-me)). Written only by `create_notification`; read and marked read by
`notification.service`. Purged after 30 days. The `notifications_push` flag row ships in the same migration (off,
`client_visible`).

| Column       | Type        | Null | Default             | Notes                                                                                                   |
| ------------ | ----------- | ---- | ------------------- | ------------------------------------------------------------------------------------------------------- |
| `id`         | uuid        | no   | `gen_random_uuid()` | primary key; also the push's Topic and the shown notification's tag                                     |
| `user_id`    | uuid        | no   |                     | references `profiles (id)` on delete cascade                                                            |
| `store_id`   | uuid        | yes  |                     | references `stores (id)` on delete set null; the store the flag is evaluated for                        |
| `event_id`   | uuid        | no   |                     | the `domain_events` id that raised it; no foreign key, the events are purged on their own 30-day clock  |
| `type`       | text        | no   |                     | the template id (`order.confirmed`, `order.new`, `order.ready`, `order.cancelled`)                      |
| `title`      | text        | no   |                     | `check (char_length(title) between 1 and 120)`                                                          |
| `body`       | text        | no   |                     | `check (char_length(body) between 1 and 300)`                                                           |
| `data`       | jsonb       | no   | `'{}'`              | `{ path, orderId }`: where a tap leads and the order it is about; never a phone number or a pickup code |
| `created_at` | timestamptz | no   | `now()`             |                                                                                                         |
| `read_at`    | timestamptz | yes  |                     | set when the inbox is opened                                                                            |

`unique (event_id, user_id)`: an event delivered twice by the queue makes one row per user.

### push_subscriptions

Added by `20261203044412_notifications.sql`. One row per browser device that turned push on, written through
[`POST /api/me/push-subscriptions`](API.md#notifications-me). Its `endpoint`, `p256dh` and `auth` are secrets of that
device ([LOGGING.md](LOGGING.md#never-logged)).

| Column         | Type        | Null | Default             | Notes                                                                                                 |
| -------------- | ----------- | ---- | ------------------- | ----------------------------------------------------------------------------------------------------- |
| `id`           | uuid        | no   | `gen_random_uuid()` | primary key; what the client keeps to `DELETE`                                                        |
| `user_id`      | uuid        | no   |                     | references `profiles (id)` on delete cascade                                                          |
| `endpoint`     | text        | no   |                     | unique; `check (char_length(endpoint) <= 1024)`. A device that signs in as someone else is re-bound   |
| `p256dh`       | text        | no   |                     | `check (char_length(p256dh) <= 200)`                                                                  |
| `auth`         | text        | no   |                     | `check (char_length(auth) <= 100)`                                                                    |
| `user_agent`   | text        | yes  |                     | `check (char_length(user_agent) <= 300)`                                                              |
| `created_at`   | timestamptz | no   | `now()`             |                                                                                                       |
| `last_seen_at` | timestamptz | no   | `now()`             | set again each time the device is saved                                                               |
| `revoked_at`   | timestamptz | yes  |                     | set when the push service answers 404 or 410: never sent to again until the device is saved once more |

### fake_gateway_orders

The fake payment provider's own records (P5.1, [PAYMENTS.md](PAYMENTS.md#the-fake-provider)), kept in a table because
the API, the worker and the reconciler are separate processes. It plays a provider: it knows our order id and nothing
else of our schema, so there is no foreign key. Read and written only by `integrations/payments/fake.ts`. Never used in
production (`utils/env.ts` refuses `PAYMENT_PROVIDER=fake` there); the table exists there, empty. Rows older than 7 days
are purged nightly (`purge_fake_gateway_orders`).

| Column         | Type        | Null | Default             | Notes                                                                                                                                                                        |
| -------------- | ----------- | ---- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | uuid        | no   | `gen_random_uuid()` | primary key; the `gatewayOrderId`                                                                                                                                            |
| `order_id`     | uuid        | no   |                     | unique; our order id, the idempotency key of `createOrder`                                                                                                                   |
| `amount_paise` | bigint      | no   |                     | `check (amount_paise > 0)`                                                                                                                                                   |
| `status`       | text        | no   | `'PENDING'`         | `check (status in ('PENDING', 'PAID', 'FAILED'))`                                                                                                                            |
| `return_url`   | text        | no   |                     | where the browser goes after the payment page                                                                                                                                |
| `notify_url`   | text        | no   |                     | where the fake's webhooks go                                                                                                                                                 |
| `expires_at`   | timestamptz | no   |                     |                                                                                                                                                                              |
| `refunds`      | jsonb       | no   | `'{}'`              | `check (jsonb_typeof(refunds) = 'object')`; `{ "<our refund id>": { "amountPaise": n, "status": "PROCESSED", "processedAt": ts } }`, keyed by our id so a repeat is a lookup |
| `paid_at`      | timestamptz | yes  |                     | stamped when `status` becomes `PAID` (trigger `fake_gateway_orders_paid_at`): the day the payment is on in the fake's settlement report (P5 PR 21)                           |
| `fee_paise`    | bigint      | no   | `0`                 | `check (fee_paise >= 0)`: the fee its settlement report shows; a test sets one                                                                                               |
| `created_at`   | timestamptz | no   | `now()`             |                                                                                                                                                                              |
| `updated_at`   | timestamptz | no   | `now()`             | set on every update by `fake_gateway_orders_set_updated_at`                                                                                                                  |

### Ledger (P5.6)

The double-entry ledger (`20261130091824_ledger.sql`, P5 PR 03). The accounts, the posting rules and what each kind of
posting moves are in [PAYMENTS.md](PAYMENTS.md#the-ledger). Every rupee is a balanced transaction of entries on
accounts. `ledger_accounts`, `ledger_transactions` and `ledger_entries` are append-only: RLS on, `select` only for
`service_role`, written by `post_journal` as the owner, and triggers refuse an update or delete of any of them, and a
truncate of the transactions or entries, even for the owner (the demo reset is the one way past). A correction is a new,
reversing transaction. Nothing posts yet and no route reads the ledger.

#### ledger_accounts

| Column     | Type                  | Null | Default             | Notes                                                            |
| ---------- | --------------------- | ---- | ------------------- | ---------------------------------------------------------------- |
| `id`       | uuid                  | no   | `gen_random_uuid()` | primary key                                                      |
| `type`     | `ledger_account_type` | no   |                     |                                                                  |
| `store_id` | uuid                  | yes  |                     | references `stores (id)`; set only on a store's `VENDOR_PAYABLE` |

The migration creates the platform's five accounts (every type but `VENDOR_PAYABLE`), and the demo reset puts them
back. Made on first use instead, two first postings creating accounts in opposite line order could deadlock, and one
would be a customer's payment. A posting names one store, so a store's `VENDOR_PAYABLE`, made on its first posting,
cannot.

Unique `(type, store_id)` with `nulls not distinct`, so the platform has one of each other account. Check
`(type = 'VENDOR_PAYABLE') = (store_id is not null)`.

#### ledger_transactions

| Column            | Type        | Null | Default             | Notes                                                                             |
| ----------------- | ----------- | ---- | ------------------- | --------------------------------------------------------------------------------- |
| `id`              | uuid        | no   | `gen_random_uuid()` | primary key                                                                       |
| `kind`            | text        | no   |                     | `check (kind ~ '^[A-Z][A-Z_]{1,39}$')`: `PAYMENT_CONFIRMED`, `ORDER_SETTLED`, ... |
| `order_id`        | uuid        | yes  |                     | references `orders (id)`                                                          |
| `external_ref`    | text        | yes  |                     | the gateway's payment, refund or payout id; 1 to 200 characters                   |
| `idempotency_key` | text        | no   |                     | unique; 1 to 200 characters                                                       |
| `occurred_at`     | timestamptz | no   | `now()`             |                                                                                   |

#### ledger_entries

| Column           | Type   | Null | Default            | Notes                                      |
| ---------------- | ------ | ---- | ------------------ | ------------------------------------------ |
| `id`             | bigint | no   | `generated always` | identity, primary key                      |
| `transaction_id` | uuid   | no   |                    | references `ledger_transactions (id)`      |
| `account_id`     | uuid   | no   |                    | references `ledger_accounts (id)`          |
| `direction`      | text   | no   |                    | `check (direction in ('DEBIT', 'CREDIT'))` |
| `amount_paise`   | bigint | no   |                    | `check (amount_paise > 0)`                 |

#### ledger_balances (view)

One row per account: `account_id`, `type`, `store_id`, `debit_paise`, `credit_paise` and `balance_paise`, the balance
on the account's normal side. `GATEWAY_CLEARING` and `GATEWAY_FEES` are debit-normal (debits minus credits); the other
four are credit-normal (credits minus debits). `security_invoker`, `select` only for `service_role`. Not materialised.

#### database_environment

One row at most, which says what this database is, so a demo reset can refuse production. `name text primary key`,
`check (name in ('local', 'staging'))`: `'production'` is not a value it can hold, and a database with no row is treated
as production. RLS on, `select` only for `service_role`, so only the owner writes it. `server/supabase/seed.sql` inserts
`'local'` (run by `supabase start` on a fresh database and by `supabase db reset`, `[db.seed] enabled = true` in
`server/supabase/config.toml`; a push to a hosted project never runs it). Staging gets `'staging'` by hand once
([DEPLOYMENT.md](DEPLOYMENT.md#seeding)); production never has a row. `reset_demo_orders()` reads it.

### payments

One payment per order (`20261201115901_payments.sql`, P5 PR 06, P5.3): the provider's order for a checkout, made by the
API outside any transaction and then attached by `attach_payment`. RLS on, `select` only for `service_role`. Its state
moves when the provider says so (PR 08 and the webhook inbox, PR 10). No card or VPA data is ever stored
([PAYMENTS.md](PAYMENTS.md#checkout)).

| Column             | Type            | Null | Default             | Constraints                                                         |
| ------------------ | --------------- | ---- | ------------------- | ------------------------------------------------------------------- |
| `id`               | uuid            | no   | `gen_random_uuid()` | primary key                                                         |
| `order_id`         | uuid            | no   |                     | references `orders (id)`, unique                                    |
| `provider`         | text            | no   |                     | `check (char_length(provider) between 1 and 40)`                    |
| `gateway_order_id` | text            | no   |                     | unique; `check (char_length(gateway_order_id) between 1 and 200)`   |
| `amount_paise`     | bigint          | no   |                     | `check (amount_paise > 0)`                                          |
| `state`            | `payment_state` | no   | `CREATED`           |                                                                     |
| `method`           | text            | yes  |                     | `check (char_length(method) <= 40)`: `upi`, `card`, … for analytics |
| `paid_at`          | timestamptz     | yes  |                     |                                                                     |
| `refunded_paise`   | bigint          | no   | `0`                 | `check (refunded_paise >= 0)`                                       |
| `created_at`       | timestamptz     | no   | `now()`             |                                                                     |
| `updated_at`       | timestamptz     | no   | `now()`             | set on every update by `payments_set_updated_at`                    |

Table check: `refunded_paise <= amount_paise`.

### refunds

Added by `20261220100100_refunds.sql` (P5 PR 07, [PAYMENTS.md](PAYMENTS.md#refunds)). A refund is asked for by a
transition function ([request_refund](#refund-functions)), in the transaction of the move that caused it, and carried
out by the worker through the payment's own provider. Always back to the original payment, never a separate transfer.
RLS on, `select` only for `service_role`; the refund functions are its writers.

| Column              | Type            | Null | Default             | Constraints                                                                                        |
| ------------------- | --------------- | ---- | ------------------- | -------------------------------------------------------------------------------------------------- |
| `id`                | uuid            | no   | `gen_random_uuid()` | primary key; our id is the provider's idempotency key for the refund                               |
| `order_id`          | uuid            | no   |                     | references `orders (id)`, indexed (`refunds_order_id_idx`)                                         |
| `payment_id`        | uuid            | no   |                     | references `payments (id)`, indexed (`refunds_payment_id_idx`)                                     |
| `amount_paise`      | bigint          | no   |                     | `check (amount_paise > 0)`                                                                         |
| `reason`            | `refund_reason` | no   |                     |                                                                                                    |
| `state`             | `refund_state`  | no   | `REQUESTED`         | partial index `refunds_open_idx (state) where state <> 'PROCESSED'`: the reconciler's open refunds |
| `gateway_refund_id` | text            | yes  |                     | unique; `check (char_length between 1 and 200)`: the provider's id, set when processed             |
| `attempts`          | integer         | no   | `0`                 | `check (attempts >= 0)`; counted by `begin_refund_attempt`                                         |
| `last_error`        | text            | yes  |                     | `check (char_length <= 500)`: what the last failed attempt said, never a payload                   |
| `requested_by`      | jsonb           | yes  |                     | the actor (`{ type, id }`) that caused it                                                          |
| `created_at`        | timestamptz     | no   | `now()`             |                                                                                                    |
| `updated_at`        | timestamptz     | no   | `now()`             | set on every update by `refunds_set_updated_at`                                                    |
| `processed_at`      | timestamptz     | yes  |                     | table check: `(state = 'PROCESSED') = (processed_at is not null)`                                  |

### payment_events

Added by `20261220100300_payment_events.sql` (P5 PR 10, [PAYMENTS.md](PAYMENTS.md#webhooks)): the webhook inbox.
`POST /api/webhooks/:provider` verifies the signature, then [record_payment_event](#record_payment_event-and-purge_payment_events)
keeps the event once. RLS on, `select` and `update` for `service_role` (the handler stamps `processed_at` and
`outcome`). Kept 30 days by `purge_payment_events`.

| Column              | Type        | Null | Default             | Constraints                                                                                                                   |
| ------------------- | ----------- | ---- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `id`                | uuid        | no   | `gen_random_uuid()` | primary key; the `payment.webhook_received` event's aggregate id                                                              |
| `provider`          | text        | no   |                     | `check (char_length between 1 and 40)`                                                                                        |
| `provider_event_id` | text        | no   |                     | `check (char_length between 1 and 200)`; unique with `provider`: a provider's retry is ignored                                |
| `kind`              | text        | no   |                     | `check (kind in ('payment', 'refund'))`                                                                                       |
| `gateway_order_id`  | text        | no   |                     | `check (char_length between 1 and 200)`                                                                                       |
| `payload`           | jsonb       | no   |                     | `check (jsonb_typeof(payload) = 'object')`: the verified event, ids and states only (the adapter strips anything personal)    |
| `received_at`       | timestamptz | no   | `now()`             | index `payment_events_received_at_idx`                                                                                        |
| `processed_at`      | timestamptz | yes  |                     | when the handler acted on it                                                                                                  |
| `outcome`           | text        | yes  |                     | `check (outcome ~ '^[A-Z][A-Z_]{1,39}$')`: `CONFIRMED`, `FAILED`, `PENDING`, `REFUND_PROCESSED`, `UNKNOWN_ORDER` or `IGNORED` |

### recon_runs, recon_items and recon_exceptions

Added by `20261222091100_reconciliation.sql` (P5 PR 21, [PAYMENTS.md](PAYMENTS.md#reconciliation)): the nightly
settlement match and what a person must look at. RLS on, revoked from `anon` and `authenticated`, `select` only for
`service_role`: rows are written by [the reconciliation functions](#reconciliation-functions). Our payments and refunds
are referenced by value, not foreign key, because the demo reset truncates them. Kept for good (a few rows a day).

`recon_runs`: one per provider and day, `unique (provider, day)`, so a repeated night changes nothing.

| Column           | Type        | Null | Default             | Notes                                     |
| ---------------- | ----------- | ---- | ------------------- | ----------------------------------------- |
| `id`             | uuid        | no   | `gen_random_uuid()` | primary key                               |
| `provider`       | text        | no   |                     | 1–40 characters                           |
| `day`            | date        | no   |                     | the day in India the report covers        |
| `matched_count`  | integer     | no   | `0`                 | items `MATCHED`                           |
| `mismatch_count` | integer     | no   | `0`                 | every other item                          |
| `fee_paise`      | bigint      | no   | `0`                 | the fees and GST posted to `GATEWAY_FEES` |
| `created_at`     | timestamptz | no   | `now()`             |                                           |

`recon_items`: one per report line of the day and one per payment or refund of ours the report left out; index
`recon_items_run_idx (run_id)`, and `recon_items_late_fee_idx (order_id, run_id)` on the unconfirmed payments with a fee
(`kind = 'PAYMENT' and status = 'STATE_MISMATCH' and fee_paise > 0`), the rows `post_late_gateway_fees` scans.

| Column               | Type   | Null | Notes                                                                              |
| -------------------- | ------ | ---- | ---------------------------------------------------------------------------------- |
| `id`                 | bigint | no   | identity primary key                                                               |
| `run_id`             | uuid   | no   | → `recon_runs`                                                                     |
| `kind`               | text   | no   | `PAYMENT` or `REFUND`                                                              |
| `status`             | text   | no   | `MATCHED`, `MISSING_OURS`, `MISSING_THEIRS`, `AMOUNT_MISMATCH` or `STATE_MISMATCH` |
| `gateway_order_id`   | text   | yes  | the provider's order                                                               |
| `refund_id`          | uuid   | yes  | ours, for a refund                                                                 |
| `order_id`           | uuid   | yes  | ours, when we have it                                                              |
| `their_amount_paise` | bigint | yes  | null for `MISSING_THEIRS`                                                          |
| `our_amount_paise`   | bigint | yes  | null for `MISSING_OURS`                                                            |
| `our_state`          | text   | yes  | the payment's or refund's state                                                    |
| `fee_paise`          | bigint | no   | `0`; the provider's fee on the line                                                |

`recon_exceptions`: what did not agree. `key` names the problem; the unique index `recon_exceptions_open_key_idx (key)
where resolved_at is null` keeps an open problem from being recorded twice. Index `recon_exceptions_created_at_idx`.
Resolving one writes an `audit_log` row (trigger `recon_exceptions_audit`, `recon_exception.resolved`).

| Column            | Type        | Null | Default             | Notes                                                                                                |
| ----------------- | ----------- | ---- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `id`              | uuid        | no   | `gen_random_uuid()` | primary key                                                                                          |
| `kind`            | text        | no   |                     | `^[A-Z][A-Z_]{1,39}$`: an item status, a `ledger_integrity()` violation or `PAID_ORDER_NOT_REFUNDED` |
| `key`             | text        | no   |                     | 1–300 characters, e.g. `AMOUNT_MISMATCH:fake:PAYMENT:<gateway order>`                                |
| `provider`        | text        | yes  |                     |                                                                                                      |
| `run_id`          | uuid        | yes  |                     | → `recon_runs`; null for one the sweep found                                                         |
| `order_id`        | uuid        | yes  |                     | ours, when known                                                                                     |
| `detail`          | jsonb       | no   | `'{}'`              | an object: ids, amounts in paise, states                                                             |
| `created_at`      | timestamptz | no   | `now()`             |                                                                                                      |
| `resolved_at`     | timestamptz | yes  |                     | set with `resolution_note` (`check ((resolved_at is null) = (resolution_note is null))`)             |
| `resolved_by`     | uuid        | yes  |                     | → `profiles`, `on delete set null`                                                                   |
| `resolution_note` | text        | yes  |                     | 1–500 characters                                                                                     |

`refunds` gained the trigger `refunds_audit`: a refund leaving `MANUAL_REVIEW` (an admin's retry, or the provider paying
it after all) writes an `audit_log` row (`refund.state_changed`).

### cancellation_policies

A store's cancellation policy, one row per version (`20261130143724_cancellation_policies.sql`, P5 PR 04, P5.8). What
the rules mean, the templates and the platform's guardrails are in
[PAYMENTS.md](PAYMENTS.md#cancellation-policies). A store with no row uses `STANDARD` as version 0, decided by the API.
`set_cancellation_policy()` is the only writer; RLS on, `select` only for `service_role`.

| Column       | Type        | Null | Default             | Notes                                                                                                          |
| ------------ | ----------- | ---- | ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `id`         | uuid        | no   | `gen_random_uuid()` | primary key                                                                                                    |
| `store_id`   | uuid        | no   |                     | references `stores (id)` on delete cascade                                                                     |
| `version`    | integer     | no   |                     | `check (version > 0)`; `unique (store_id, version)`                                                            |
| `template`   | text        | no   |                     | `FLEXIBLE`, `STANDARD`, `STRICT` or `CUSTOM`                                                                   |
| `rules`      | jsonb       | no   |                     | an array of 1 to 20 rules (`{ stage, withinMinutesOfPayment?, customerMayCancel, refundPercent }`)             |
| `summary`    | text        | no   |                     | 1 to 1000 characters (the longest valid custom policy's sentence runs past 300); the sentence a customer reads |
| `is_active`  | boolean     | no   | `false`             | at most one active row per store (`cancellation_policies_one_active_idx`)                                      |
| `created_by` | uuid        | yes  |                     | references `profiles (id)` on delete set null                                                                  |
| `created_at` | timestamptz | no   | `now()`             |                                                                                                                |

A version is never changed, only retired: `cancellation_policies_keep_versions` refuses any update but `is_active`
going from true to false and `created_by` being cleared (the `on delete set null` of an account deletion). Checkout
(P5 PR 05) snapshots the active version onto the order.

### complaints

A customer's complaint (`20261217115654_complaints.sql`, P7-B PR 07): about a collected order, to its store, or to the
grievance officer (an admin). RLS on; the functions [below](#open_complaint-answer_complaint-and-escalate_complaints) are its
only writers in the app. `service_role` may also write it, for the tests' cleanup.

| Column                                      | Type        | Null | Default             | Notes                                                                                                                                  |
| ------------------------------------------- | ----------- | ---- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                        | uuid        | no   | `gen_random_uuid()` | primary key                                                                                                                            |
| `order_id`                                  | uuid        | yes  |                     | references `orders (id)` on delete set null; null for one about no single order                                                        |
| `user_id`                                   | uuid        | no   |                     | references `profiles (id)`: an account with a complaint cannot be deleted, as with an order                                            |
| `store_id`                                  | uuid        | yes  |                     | references `stores (id)`; null when it went straight to an admin (the grievance officer, or `REVIEW_LIMIT`), and then no store sees it |
| `kind`                                      | text        | no   |                     | `WRONG_ITEM`, `MISSING_ITEM`, `QUALITY`, `LATE`, `REFUND` or `OTHER` (`COMPLAINT_KINDS`, with a test that the two agree)               |
| `body`                                      | text        | no   |                     | 1 to 1000 characters: the customer's words. Never in an event, an audit row, a notification or a log                                   |
| `status`                                    | text        | no   |                     | `OPEN` (the store's to answer), `ESCALATED` (an admin's) or `RESOLVED`                                                                 |
| `escalation_reason`                         | text        | yes  |                     | `GRIEVANCE_OFFICER`, `REVIEW_LIMIT`, `REFUND_ASKED` or `STORE_TIMEOUT`; kept after it is resolved                                      |
| `store_note`                                | text        | yes  |                     | at most 500: what the store told the admin when it asked for a refund; never shown to the customer                                     |
| `resolution`                                | text        | yes  |                     | `PUT_RIGHT` (upheld; counts towards `complaint_review_limit`) or `DECLINED`                                                            |
| `resolution_note`                           | text        | yes  |                     | at most 500; shown to the customer                                                                                                     |
| `decided_by`                                | uuid        | yes  |                     | references `profiles (id)` on delete set null                                                                                          |
| `photo_upload_id`                           | uuid        | yes  |                     | references `media_uploads (id)` on delete set null: its private photo; null again once the sweep deletes it                            |
| `created_at`, `acknowledged_at`             | timestamptz | no   | `now()`             | the same moment: the 48-hour duty to acknowledge is met by construction                                                                |
| `escalated_at`, `overdue_at`, `resolved_at` | timestamptz | yes  |                     | `overdue_at` is set once, so admins are warned once                                                                                    |

`complaints_audit` writes `complaint.changed` rows for the status, resolution, who decided and `overdue_at` only:
a store's managers read them, so never the text.

### store_reviews, item_ratings, rating_aggregates and review_blocked_words

Ratings (`20261225110000_reviews.sql`, P7 PR 02): a customer rates a collected order of theirs once, and may change it for
24 hours. RLS on with no policy, `service_role` only; [`submit_review`](#submit_review-and-recount_rating) writes a
review, and `report_review` and `moderate_review` change its status (P7 PR 03); nothing else writes in the app
(`service_role` also deletes, for the tests' cleanup). Indexes: `(store_id, status, created_at desc)` for a café's lists,
`(status, created_at desc)` for the admin's queue, and one on each foreign key to `profiles`.

`store_reviews`, one per order:

| Column                                             | Type                    | Null | Default             | Notes                                                                                                                                                             |
| -------------------------------------------------- | ----------------------- | ---- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                               | uuid                    | no   | `gen_random_uuid()` | primary key                                                                                                                                                       |
| `order_id`                                         | uuid                    | no   |                     | unique; references `orders (id)`                                                                                                                                  |
| `store_id`                                         | uuid                    | no   |                     | references `stores (id)`                                                                                                                                          |
| `user_id`                                          | uuid                    | no   |                     | references `profiles (id)` on delete cascade                                                                                                                      |
| `rating`                                           | smallint                | no   |                     | 1–5: stars for the café                                                                                                                                           |
| `comment`                                          | text                    | yes  |                     | 1–500 characters. Never in an event, an audit row or a log                                                                                                        |
| `tags`                                             | text[]                  | no   | `'{}'`              | at most 10, from `LIMITS.review.tags` (checked by the API)                                                                                                        |
| `status`                                           | text                    | no   | `'PUBLISHED'`       | `PUBLISHED`, `FLAGGED` (the comment tripped `review_blocked_words`; counts nowhere until an admin publishes it) or `HIDDEN` (an edit keeps it hidden)             |
| `created_at`, `updated_at`                         | timestamptz             | no   | `now()`             | the 24-hour edit window runs from `created_at`; `set_updated_at`                                                                                                  |
| `reported_reason`, `reported_at`, `reported_by`    | text, timestamptz, uuid | yes  |                     | why a café's manager or owner reported it (1–200 characters), when and who (references `profiles (id)` on delete set null); written by `report_review` (P7 PR 03) |
| `moderated_reason`, `moderated_at`, `moderated_by` | text, timestamptz, uuid | yes  |                     | why an admin published or hid it (1–200 characters), when and who (references `profiles (id)` on delete set null); written by `moderate_review`                   |

`item_ratings`: a thumb for one order line, `rating` 5 (up) or 1 (down). Columns `id`, `review_id` (references
`store_reviews (id)` on delete cascade; not in the roadmap's drawing: an edit replaces a review's thumbs, and a recount
reads its status), `order_item_id` (unique, references `order_items (id)` on delete cascade), `menu_item_id` (the
roadmap's `catalog_item_id`), `store_id`, `user_id` (on delete cascade), `rating`, `created_at`.

`rating_aggregates`: `(entity_type, entity_id)` primary key, `entity_type` `store` or `menu_item`, `rating_count` and
`rating_sum` of the PUBLISHED ratings, `updated_at`. Recounted in the review's own transaction; the shown value is
computed at read time from `rating_min_count`, `rating_prior_mean` and `rating_prior_weight` (`server/src/domain/ratings.ts`,
P7 PR 03), so no `display_rating` column.

`review_blocked_words`: `word` (primary key, lower case, 2–40 characters). A comment holding one as a whole word, case
blind, is `FLAGGED`. Data, so an admin can grow it; the migration seeds a few.

`store_reviews_audit` writes `review.changed` rows for the status only.

### order_windows, order_window_items and order_window_runs

Pre-orders (`20261218142543_order_windows.sql`, P7-B PR 09): a store sells chosen items only until a cutoff, cooks them as
one batch and hands them over at a set time. `order_windows` is the manager's rule, `order_window_runs` its dated
occurrences, so one Friday can be moved or skipped alone. RLS on, all three revoked from `public`, `anon` and `authenticated`
and `select`, `insert`, `update` and `delete` for `service_role`; the functions [below](#order-window-functions) are their
only writers in the app. An order is placed against a run by [create_checkout](#create_checkout) (P7-B PR 11); the
`order_windows` flag is on since `20261225100000_preorder_cancel.sql` (P7-B PR 14b). Times are store-local (`stores.timezone`), like [`store_hours`](#store_hours).

`order_windows`:

| Column               | Type        | Null | Default             | Constraints                                                                                                             |
| -------------------- | ----------- | ---- | ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `id`                 | uuid        | no   | `gen_random_uuid()` | primary key                                                                                                             |
| `store_id`           | uuid        | no   |                     | references `stores (id)` on delete cascade                                                                              |
| `name`               | text        | no   |                     | `check (char_length(name) between 1 and 40)`                                                                            |
| `repeat_weekdays`    | smallint[]  | no   | `'{}'`              | `check (repeat_weekdays <@ '{1,...,7}')`: ISO pickup days; empty for a one-off on `once_on`                             |
| `once_on`            | date        | yes  |                     | the day of a one-off; `check ((cardinality(repeat_weekdays) = 0) = (once_on is not null))`                              |
| `opens_days_before`  | smallint    | no   | `0`                 | `check (between 0 and 13)`: days before the pickup day that orders open                                                 |
| `opens_at`           | time        | yes  |                     | null for a one-off that takes orders from the moment it is saved; `check (opens_at is not null or once_on is not null)` |
| `cutoff_days_before` | smallint    | no   | `0`                 | `check (between 0 and 13)`                                                                                              |
| `cutoff_at`          | time        | no   |                     | when orders close                                                                                                       |
| `pickup_from`        | time        | no   |                     | `check (pickup_from < pickup_until)`                                                                                    |
| `pickup_until`       | time        | no   |                     |                                                                                                                         |
| `max_orders`         | integer     | yes  |                     | `check (between 1 and 10000)`; null for no limit                                                                        |
| `allow_modifiers`    | boolean     | no   | `false`             | whether customers may pick options                                                                                      |
| `allow_notes`        | boolean     | no   | `false`             |                                                                                                                         |
| `created_at`         | timestamptz | no   | `now()`             |                                                                                                                         |
| `deleted_at`         | timestamptz | yes  |                     | set by `delete_order_window`; a deleted window is never read again                                                      |

Two more checks order the times with `order_window_minute()` (minutes from the pickup day's midnight, negative before it):
orders open before they close (when `opens_at` is set), and close by the time pickup starts.

`order_window_items` (primary key `window_id`, `menu_item_id`; an item may be in several live windows at once):

| Column                      | Type    | Null | Default | Constraints                                                                 |
| --------------------------- | ------- | ---- | ------- | --------------------------------------------------------------------------- |
| `window_id`                 | uuid    | no   |         | references `order_windows (id)` on delete cascade                           |
| `menu_item_id`              | uuid    | no   |         | references `menu_items (id)` on delete cascade                              |
| `max_qty`                   | integer | yes  |         | `check (between 1 and 10000)`: the most portions per run; null for no limit |
| `fixed_modifier_option_ids` | uuid[]  | no   | `'{}'`  | the choice cooked when customers may not pick options; empty when they may  |

`order_window_runs` (unique `window_id`, `occurrence_on` and unique `window_id`, `pickup_on`):

| Column          | Type        | Null | Default             | Constraints                                                                                                                   |
| --------------- | ----------- | ---- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `id`            | uuid        | no   | `gen_random_uuid()` | primary key                                                                                                                   |
| `window_id`     | uuid        | no   |                     | references `order_windows (id)` on delete cascade                                                                             |
| `store_id`      | uuid        | no   |                     | references `stores (id)` on delete cascade; the window's store, so its audit rows reach the store's managers                  |
| `occurrence_on` | date        | no   |                     | the schedule's day this run stands for; it stays when a manager moves the pickup, so the daily job never makes that day again |
| `pickup_on`     | date        | no   |                     | the store's pickup day                                                                                                        |
| `opens_at`      | timestamptz | no   |                     | `check (opens_at < cutoff_at and cutoff_at <= pickup_from and pickup_from < pickup_until)`                                    |
| `cutoff_at`     | timestamptz | no   |                     |                                                                                                                               |
| `pickup_from`   | timestamptz | no   |                     |                                                                                                                               |
| `pickup_until`  | timestamptz | no   |                     |                                                                                                                               |
| `skipped`       | boolean     | no   | `false`             | a skipped run takes no orders                                                                                                 |
| `changed_at`    | timestamptz | yes  |                     | set when a manager moved or skipped this run alone: editing the window leaves it as they made it                              |
| `closed_at`     | timestamptz | yes  |                     | set by `close_order_window_runs` when the cutoff has passed; cleared whenever the run moves (P7-B PR 13, 14b)                 |
| `reminded_at`   | timestamptz | yes  |                     | set by `remind_order_window_pickups`; cleared whenever the run moves                                                          |
| `cancel_until`  | timestamptz | yes  |                     | the new `pickup_from`, set when a run with paid or paying orders is moved: they may cancel free until it (P7-B PR 14b)        |

Audit: `order_windows_audit` (insert and update) writes `order_window.changed`; `order_window_runs_audit` (update only: the
daily job inserts runs, a manager's own change is an update) writes `order_window_run.changed`. A save that changes the
items writes its own `order_window.changed` row with `{ items: [old, new] }` (`save_order_window`).

### announcements

The banner's posted slides (`20261221120000_announcements.sql`, P7-B.4): a café's special, holiday menu, news or
offer, shown at the top of its menu from `starts_at` until `ends_at`; with `store_id` null, a platform notice over the
store list, posted by an admin. The banner itself (these plus the automatic slides) is built per read by
`server/src/domain/banner.ts` ([API.md](API.md#store-banner)).

| Column         | Type        | Null | Default             | Constraints                                                                                                  |
| -------------- | ----------- | ---- | ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `id`           | uuid        | no   | `gen_random_uuid()` | primary key                                                                                                  |
| `store_id`     | uuid        | yes  |                     | references `stores (id)` on delete cascade; null: a platform notice                                          |
| `kind`         | text        | no   |                     | `SPECIAL`, `HOLIDAY`, `ANNOUNCEMENT` or `PROMOTION`                                                          |
| `title`        | text        | no   |                     | 1–60 characters                                                                                              |
| `body`         | text        | yes  |                     | at most 200 characters                                                                                       |
| `image_url`    | text        | yes  |                     | a `/media/…` photo of the store's; kept from the sweep while the slide is not deleted (`media_upload_shown`) |
| `menu_item_id` | uuid        | yes  |                     | references `menu_items (id)` on delete set null; the item "Order now" opens                                  |
| `position`     | smallint    | no   | `0`                 | the order among a store's slides                                                                             |
| `starts_at`    | timestamptz | no   | `now()`             |                                                                                                              |
| `ends_at`      | timestamptz | yes  |                     | `check (ends_at > starts_at)`; null: until it is taken down                                                  |
| `created_by`   | uuid        | yes  |                     | references `profiles (id)` on delete set null                                                                |
| `created_at`   | timestamptz | no   | `now()`             |                                                                                                              |
| `deleted_at`   | timestamptz | yes  |                     | set by a delete (soft)                                                                                       |

`announcements_enforce_limit` (before insert or update) refuses a row that becomes live (not deleted, not ended) when
its store (or the platform) already has `site_settings.max_active_announcements` such rows, scheduled ones included:
`ANNOUNCEMENT_LIMIT_REACHED` with `detail` `{ "max": n }`. It counts under a per-store advisory lock
(`announcements:<store id or platform>`), so two posts at once cannot both pass. Audit: `announcements_audit` (insert
and update) writes `announcement.changed`.

### Analytics rollups

`20261225120200_analytics_rollups.sql` (P7 PR 06). Derived data: every column is defined in
[ANALYTICS.md](ANALYTICS.md), and any row can be rebuilt. All four have RLS on, are revoked from the browser roles,
and cascade from their store.

| Table                    | Primary key                               | Columns besides                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analytics_store_daily`  | `(store_id, business_date)`               | `orders_paid`, `orders_collected`, `orders_expired`, `orders_cancelled`, `orders_rejected`, `gross_sales_paise`, `refunds_paise`, `net_sales_paise`, `commission_paise`, `avg_accept_seconds`, `avg_prep_minutes`, `p90_prep_minutes`, `sla_breaches`, `unique_customers`, `new_customers`, `rating_count`, `rating_sum`, `rebuilt_at` |
| `analytics_item_daily`   | `(store_id, business_date, menu_item_id)` | `template_item_id`, `qty_sold`, `gross_sales_paise`, `qty_refunded`; `menu_item_id` cascades                                                                                                                                                                                                                                           |
| `analytics_store_hourly` | `(store_id, business_date, hour)`         | `orders`, `avg_prep_minutes`, `prep_orders` (the orders the average measured; null on rows from before the column)                                                                                                                                                                                                                     |
| `analytics_dirty`        | `(store_id, business_date)`               | none: a day waiting for the sweep                                                                                                                                                                                                                                                                                                      |

### store_token_counters

Added by `20261202150451_pickup.sql`. One row per store and business day: the last token number given. RLS on, no
policies; `service_role` may `select`, `insert` and `update` it, nobody else anything. `next_pickup_token` is its only writer.

| Column          | Type    | Null | Default | Constraints                                                             |
| --------------- | ------- | ---- | ------- | ----------------------------------------------------------------------- |
| `store_id`      | uuid    | no   |         | references `stores (id)` on delete cascade                              |
| `business_date` | date    | no   |         | the day, as `business_date()` computes it                               |
| `last_value`    | integer | no   | `0`     | `check (last_value >= 0)`; primary key is (`store_id`, `business_date`) |

### menu_item_costs, modifier_option_costs and store_expenses

Costs and expenses (`20261226120000_costs.sql`, P7 PR 13): bookkeeping a manager or owner types in; no money moves. RLS
on with no policy, `service_role` only; the four functions under [Cost functions](#cost-functions) are the writers.

`menu_item_costs`: `id`, `store_id` (the item's store), `menu_item_id` (on delete cascade), `unit_cost_paise` (0 to
10000000), `effective_from`, `created_by`, `created_at`; unique `(menu_item_id, effective_from)`.
`modifier_option_costs` is the same with `modifier_option_id`. A cost applies from its day on and is never snapshotted
on an order, so one entered late corrects the days after it. A branch dish or option with no cost by a day takes its
template's (`template_item_id`, `template_option_id`).

`store_expenses`: `id` (the client's, so a retry writes once), `store_id`, `category`, `amount_paise` (1 to 1000000000),
`incurred_on`, `recurrence` (`ONE_TIME` or `MONTHLY`: the amount belongs to the whole calendar month of `incurred_on`),
`note` (at most 200 characters; never in an audit row or an event), `created_by`, `created_at`, `deleted_at` (removed
expenses are kept).

## Indexes

| Index                                                                                                     | Columns                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `brands_owner_id_idx`                                                                                     | `brands (owner_id)`                                                                                                                     |
| `cart_handoffs_store_id_idx`, `cart_handoffs_chat_id_idx`, `cart_handoffs_expires_at_idx`                 | `cart_handoffs (store_id)`, `(chat_id)`, `(expires_at)`                                                                                 |
| `cart_handoffs_order_id_idx`                                                                              | `cart_handoffs (order_id) where order_id is not null`                                                                                   |
| `analytics_item_daily_menu_item_idx`                                                                      | `analytics_item_daily (menu_item_id)`                                                                                                   |
| `orders_unsettled_idx`                                                                                    | `orders (updated_at) where settled_at is null and status in ('COLLECTED', 'EXPIRED')`, the reconciler's settlement sweep                |
| `payments_paid_at_idx`                                                                                    | `payments (paid_at) where paid_at is not null`, the settlement match's day                                                              |
| `refunds_processed_at_idx`                                                                                | `refunds (processed_at) where processed_at is not null`, the settlement match's day                                                     |
| `store_memberships_store_id_idx`                                                                          | `store_memberships (store_id)`, the team list                                                                                           |
| `store_memberships_created_by_idx`                                                                        | `store_memberships (created_by)`                                                                                                        |
| `stock_movements_item_time_idx`                                                                           | `stock_movements (menu_item_id, created_at desc)`, an item's trail                                                                      |
| `stock_movements_store_time_idx`                                                                          | `stock_movements (store_id, created_at desc)`, the store's trail                                                                        |
| `refunds_order_id_idx`, `refunds_payment_id_idx`                                                          | `refunds (order_id)`, `refunds (payment_id)`                                                                                            |
| `refunds_open_idx`                                                                                        | `refunds (state) where state <> 'PROCESSED'`, the reconciler's and the admin's open refunds                                             |
| `payment_events_received_at_idx`                                                                          | `payment_events (received_at)`, the retention purge                                                                                     |
| `notifications_user_created_idx`                                                                          | `notifications (user_id, created_at desc, id desc)`, the inbox: one user's rows, newest first; the id breaks ties for the page cursor   |
| `notifications_created_idx`                                                                               | `notifications (created_at)`, the 30-day purge                                                                                          |
| `notifications_store_idx`                                                                                 | `notifications (store_id)`, a store's deletion setting it to null                                                                       |
| `push_subscriptions_user_idx`                                                                             | `push_subscriptions (user_id)`, `create_notification`'s read of a user's live devices, the device cap, an account's deletion            |
| unique constraint                                                                                         | `notifications (event_id, user_id)`; `push_subscriptions (endpoint)`                                                                    |
| `store_invites_open_email_key`                                                                            | unique `store_invites (store_id, email)` where `accepted_at is null and revoked_at is null`                                             |
| `store_invites_store_id_idx`                                                                              | `store_invites (store_id)`                                                                                                              |
| `store_invites_created_by_idx`                                                                            | `store_invites (created_by)`                                                                                                            |
| `store_invites_accepted_by_idx`                                                                           | `store_invites (accepted_by)`                                                                                                           |
| `brand_invites_open_key`                                                                                  | unique `brand_invites (brand_id)` where `accepted_at is null and revoked_at is null`                                                    |
| `brand_invites_brand_id_idx`                                                                              | `brand_invites (brand_id)`, the foreign key and the cascade                                                                             |
| `brand_invites_created_by_idx`                                                                            | `brand_invites (created_by)`                                                                                                            |
| `brand_invites_accepted_by_idx`                                                                           | `brand_invites (accepted_by)`                                                                                                           |
| `stores_brand_id_idx`                                                                                     | `stores (brand_id)`                                                                                                                     |
| `menu_items_store_id_category_idx`                                                                        | `menu_items (store_id, category)`                                                                                                       |
| `orders_user_id_created_at_idx`                                                                           | `orders (user_id, created_at)`                                                                                                          |
| `orders_status_created_at_idx`                                                                            | `orders (status, created_at)`                                                                                                           |
| `orders_store_id_status_created_at_idx`                                                                   | `orders (store_id, status, created_at desc)`: one store's board (P2.3)                                                                  |
| `order_items_menu_item_id_idx`                                                                            | `order_items (menu_item_id)`                                                                                                            |
| `orders_user_id_idempotency_key_idx`                                                                      | `orders (user_id, idempotency_key)`, unique, `where idempotency_key is not null`                                                        |
| `domain_events_aggregate_idx`                                                                             | `domain_events (aggregate_type, aggregate_id, occurred_at)`                                                                             |
| `audit_log_entity_idx`                                                                                    | `audit_log (entity_type, entity_id, id desc)`                                                                                           |
| `audit_log_entity_type_idx`                                                                               | `audit_log (entity_type, id desc)`                                                                                                      |
| `audit_log_store_idx`                                                                                     | `audit_log (store_id, id desc)`                                                                                                         |
| `audit_log_actor_idx`                                                                                     | `audit_log (actor_id, id desc)`                                                                                                         |
| `session_activity_user_id_idx`                                                                            | `session_activity (user_id)`, for the cascade from `profiles`                                                                           |
| `fake_gateway_orders_created_at_idx`                                                                      | `fake_gateway_orders (created_at)`, for the nightly purge                                                                               |
| `ledger_accounts_store_idx`                                                                               | `ledger_accounts (store_id)`                                                                                                            |
| `ledger_transactions_order_idx`                                                                           | `ledger_transactions (order_id)`                                                                                                        |
| `ledger_entries_account_idx`                                                                              | `ledger_entries (account_id)`                                                                                                           |
| `ledger_entries_transaction_idx`                                                                          | `ledger_entries (transaction_id)`                                                                                                       |
| unique constraint                                                                                         | `ledger_accounts (type, store_id)` (`nulls not distinct`), `ledger_transactions (idempotency_key)`                                      |
| `orders_cancellation_policy_id_idx`                                                                       | `orders (cancellation_policy_id)`, for the foreign key                                                                                  |
| `orders_hold_expires_at_idx`                                                                              | `orders (hold_expires_at)` where `status = 'PENDING_PAYMENT'`: `expire_holds`' scan, only the open holds                                |
| `orders_acceptance_deadline_idx`                                                                          | `orders (acceptance_deadline)` where `status = 'AWAITING_ACCEPTANCE'`: `expire_acceptance`' scan, only the orders waiting for the store |
| `orders_sla_deadline_idx`                                                                                 | `orders (sla_deadline)` where `status in ('PLACED', 'PREPARING') and sla_breached_at is null`: `detect_sla_breaches`' scan              |
| `orders_pickup_deadline_idx`                                                                              | `orders (pickup_deadline)` where `status = 'READY'`: `expire_pickup_windows`' scan                                                      |
| `orders_store_day_token_idx`                                                                              | unique `orders (store_id, business_date, pickup_token)` where `pickup_token is not null`: one token per store and day                   |
| `orders_store_ready_idx`                                                                                  | `orders (store_id)` where `status in ('READY', 'EXPIRED')`: the counter screen's and the code check's scan                              |
| `menu_item_costs_store_idx`, `modifier_option_costs_store_idx`                                            | `(store_id)` on each cost table; the unique `(…, effective_from)` constraints serve the cost-in-effect reads                            |
| `store_expenses_store_idx`                                                                                | `store_expenses (store_id, incurred_on desc)` where `deleted_at is null`                                                                |
| `menu_item_costs_created_by_idx`, `modifier_option_costs_created_by_idx`, `store_expenses_created_by_idx` | `(created_by)`, for the set-null on a profile's delete                                                                                  |
| `cancellation_policies_one_active_idx`                                                                    | unique `cancellation_policies (store_id)` where `is_active`, also the active-policy read                                                |
| `cancellation_policies_created_by_idx`                                                                    | `cancellation_policies (created_by)`, for the set-null on a profile's delete                                                            |
| `order_windows_store_idx`                                                                                 | `order_windows (store_id)` where `deleted_at is null`: a store's live pre-orders                                                        |
| `announcements_store_idx`                                                                                 | `announcements (store_id, position)` where `deleted_at is null`: a store's live slides in order                                         |
| `order_window_items_item_idx`                                                                             | `order_window_items (menu_item_id)`: the foreign key's cascade on an item's delete (an item may be in several windows)                  |
| `order_window_runs_store_idx`                                                                             | `order_window_runs (store_id, cutoff_at)`: a store's open runs                                                                          |
| `orders_window_run_idx`                                                                                   | `orders (window_run_id)` where `window_run_id is not null`: the orders of one run                                                       |
| `orders_window_run_live_idx`                                                                              | `orders (window_run_id)` where the order is not `ABANDONED`, `CANCELLED` or `REJECTED`: the places a run has taken                      |
| `order_window_runs_to_close_idx`                                                                          | `order_window_runs (cutoff_at)` where `closed_at is null`                                                                               |
| `order_window_runs_to_remind_idx`                                                                         | `order_window_runs (pickup_from)` where `reminded_at is null and not skipped`                                                           |
| `complaints_store_order_key`                                                                              | unique `complaints (order_id)` where `store_id is not null`: an order is reported to its store once                                     |
| `complaints_officer_order_key`                                                                            | unique `complaints (order_id)` where `store_id is null and status <> 'RESOLVED'`: one open complaint per order with the officer         |
| `complaints_order_idx`, `complaints_decided_by_idx`                                                       | the foreign keys' set-null on a delete                                                                                                  |
| `complaints_user_idx`                                                                                     | `complaints (user_id, created_at desc)`: a customer's list and their upheld count                                                       |
| `complaints_photo_key`                                                                                    | unique `complaints (photo_upload_id)`: one photo belongs to one complaint; also the foreign key's set-null                              |
| `complaints_store_idx`                                                                                    | `complaints (store_id, status, created_at)`: the store's list                                                                           |
| `complaints_unresolved_idx`                                                                               | `complaints (created_at)` where `status <> 'RESOLVED'`: the admin's list and the sweep                                                  |
| unique constraint                                                                                         | `cancellation_policies (store_id, version)`                                                                                             |
| unique constraint                                                                                         | `fake_gateway_orders (order_id)`, our order id: the fake's idempotency key                                                              |
| unique constraint                                                                                         | `refunds (gateway_refund_id)`, `payment_events (provider, provider_event_id)`                                                           |
| unique constraint                                                                                         | `order_items (order_id, line_number)`                                                                                                   |
| unique constraint                                                                                         | `profiles (email)`, `orders (order_number)`, `store_memberships (user_id, store_id)`                                                    |

`audit_log` is indexed on `occurred_at` (`20261224111156_audit_log_occurred_at_index.sql`): the Audit log's date filter
reads it, and the 13-month retention purge ([JOBS.md](JOBS.md), [ROADMAP](../plans/ROADMAP.md) P9.5) will delete by it. `site_settings` has no indexes on purpose (one row), including on `updated_by`. `session_activity.last_seen_at` has
none either: the API moves it every few minutes per session, and an index would cost each of those updates an index
write for one small nightly scan.

### whatsapp_events

Added by `20261221140000_whatsapp_numbers.sql` (P7-B PR 19). One row per WhatsApp message Meta delivered to a café's
number, written only by `record_whatsapp_event`, so a message Meta sends twice is handled once. Purged 14 days after
it arrived by `purge-whatsapp-events` (21:32 UTC). The sender and the text are personal: never logged.

| Column            | Type        | Null | Default             | Notes                                                                                                             |
| ----------------- | ----------- | ---- | ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `id`              | uuid        | no   | `gen_random_uuid()` | primary key; the `whatsapp.received` event's aggregate                                                            |
| `message_id`      | text        | no   |                     | unique; Meta's `wamid`                                                                                            |
| `phone_number_id` | text        | no   |                     | the number it was sent to                                                                                         |
| `store_id`        | uuid        | yes  |                     | references `stores (id)` on delete set null; the café that holds that number                                      |
| `wa_id`           | text        | no   |                     | the sender: business-scoped user id, else number                                                                  |
| `sender_phone`    | text        | yes  |                     | the sender's number, when Meta sends it                                                                           |
| `type`            | text        | no   |                     | `text`, `image`, …                                                                                                |
| `body`            | text        | yes  |                     | the text of a `text` message, or the id of the button or row an `interactive` one tapped; at most 4096 characters |
| `sender_name`     | text        | yes  |                     | at most 100 characters; the name WhatsApp shows for the sender (P7-B.3b)                                          |
| `received_at`     | timestamptz | no   | `now()`             |                                                                                                                   |
| `sent_at`         | timestamptz | yes  |                     | when the customer sent it (Meta's `timestamp`), never later than `received_at`; the chat's window runs from it    |
| `handled_at`      | timestamptz | yes  |                     | set by the worker once it acted on the message                                                                    |

### phone_code_sends

Added by `20261223090300_phone_code_sends.sql` (security scan F3, F8). The last day's phone codes the Send SMS hook
sent, for `claim_phone_code`'s bounds; it deletes older rows as it counts. RLS on, `service_role` only. Since
`20261227100000_phone_code_webhook_id.sql` `claim_phone_code` takes `p_webhook_id` too and answers `REPEAT`, counting
nothing, for an id already among the rows.

| Column       | Type        | Null | Default  | Notes                                                                                                                                            |
| ------------ | ----------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`         | bigint      | no   | identity | primary key                                                                                                                                      |
| `user_id`    | uuid        | no   |          | references `profiles (id)` on delete cascade                                                                                                     |
| `phone_hash` | text        | no   |          | SHA-256 of the number: only "the same number" is needed                                                                                          |
| `sent_at`    | timestamptz | no   |          | indexed alone, with `user_id` and with `phone_hash`                                                                                              |
| `webhook_id` | text        | yes  |          | the hook call's `webhook-id`, unique where set (`20261227100000_phone_code_webhook_id.sql`): a call delivered again is not counted or sent again |

### whatsapp_link_codes

Added by `20261221140100_whatsapp_link.sql` (P7-B PR 20). One live code per account (`POST /api/me/whatsapp/link-code`
replaces it). Only the SHA-256 of the code is kept.

| Column       | Type        | Null | Default | Notes                                                     |
| ------------ | ----------- | ---- | ------- | --------------------------------------------------------- |
| `user_id`    | uuid        | no   |         | primary key; references `profiles (id)` on delete cascade |
| `code_hash`  | text        | no   |         | unique; 64 hex characters                                 |
| `expires_at` | timestamptz | no   |         | 10 minutes after it was made                              |
| `used_at`    | timestamptz | yes  |         | set by `link_whatsapp`; a used code links nothing again   |
| `created_at` | timestamptz | no   | `now()` |                                                           |

### whatsapp_sends

Added by `20261221140200_whatsapp_updates.sql` (P7-B PR 21). One row per WhatsApp order update claimed under the
month's cap; each try Meta may have accepted counts as a place (`attempts`). It never sends twice once the send is recorded (`sent_at`); a send whose outcome is unknown (Meta accepted it but the answer was lost) is retried and can arrive twice. Purged 62 days after the claim by
`purge-whatsapp-sends` (21:37 UTC).

| Column            | Type        | Null | Default | Notes                                                                                                  |
| ----------------- | ----------- | ---- | ------- | ------------------------------------------------------------------------------------------------------ |
| `notification_id` | uuid        | no   |         | primary key; the notification it carries (no foreign key: notifications are purged on their own clock) |
| `store_id`        | uuid        | yes  |         | the café it was sent from                                                                              |
| `claimed_at`      | timestamptz | no   |         | when the worker took a place under the cap                                                             |
| `attempts`        | integer     | no   | `1`     | places it holds this month: one per try; a refusal Meta confirmed gives one back                       |
| `sent_at`         | timestamptz | yes  |         | set once Meta accepted it                                                                              |

### whatsapp_chats

Added by `20261221150000_whatsapp_chats.sql` (P7-B PRs 22–25). One customer at one café, `unique (store_id, wa_id)`:
the bot's state and, once "Message the café" hands it over, the staff inbox's. Written by the worker
(`whatsappChat.service.ts`) and the inbox routes; gone with its store.

| Column                | Type        | Null | Default             | Notes                                                                                                                                                        |
| --------------------- | ----------- | ---- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                  | uuid        | no   | `gen_random_uuid()` | primary key                                                                                                                                                  |
| `store_id`            | uuid        | no   |                     | references `stores (id)` on delete cascade                                                                                                                   |
| `wa_id`               | text        | no   |                     | at most 160 characters; who writes (as `whatsapp_events.wa_id`); never sent to a browser                                                                     |
| `customer_name`       | text        | yes  |                     | at most 100 characters; the name WhatsApp shows, what the inbox calls the chat                                                                               |
| `mode`                | text        | no   | `'BOT'`             | `BOT` or `STAFF` (handed to the inbox; the bot stays quiet)                                                                                                  |
| `state`               | jsonb       | no   | `'{}'`              | what the bot waits for (a quantity, a report's text); an object of at most 1 kB                                                                              |
| `cart`                | jsonb       | no   | `'[]'`              | PR 25: `[{ itemId, quantity }]`, never a price; at most `max_lines_per_order` lines (the bot)                                                                |
| `order_id`            | uuid        | yes  |                     | the order "Report a problem" handed over with; no foreign key (`reset_demo_orders` truncates)                                                                |
| `last_inbound_at`     | timestamptz | no   | `now()`             | the customer's last message: a staff reply is refused 24 hours after it; never moves back (`whatsapp_chats_bump_version` keeps the later of the old and new) |
| `handed_over_at`      | timestamptz | yes  |                     | when the chat last went to the inbox (the turn's commit, not the message's arrival); a reply or release may name it (`CHAT_HANDED_OVER_AGAIN`)               |
| `last_staff_reply_at` | timestamptz | yes  |                     | `hand_back_chats` returns a chat to the bot 24 hours after the latest of this, the handover and its newest staff reply (one still pending included)          |
| `created_at`          | timestamptz | no   | `now()`             |                                                                                                                                                              |
| `version`             | integer     | no   | `0`                 | +1 on every update (`whatsapp_chats_bump_version` trigger): a bot turn's compare-and-set                                                                     |

### whatsapp_messages

Added by `20261221150000_whatsapp_chats.sql` (P7-B PR 23). The inbox's messages: the customer's while the staff have
the chat (`IN`) and the staff's replies (`OUT`), scoped to the store. Purged 90 days after they were written by
`purge-whatsapp-messages` (21:42 UTC). Personal: never logged, never cached.

| Column       | Type        | Null | Default             | Notes                                                                                                                                                                 |
| ------------ | ----------- | ---- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | uuid        | no   | `gen_random_uuid()` | primary key                                                                                                                                                           |
| `chat_id`    | uuid        | no   |                     | references `whatsapp_chats (id)` on delete cascade                                                                                                                    |
| `store_id`   | uuid        | no   |                     | references `stores (id)` on delete cascade                                                                                                                            |
| `direction`  | text        | no   |                     | `IN` or `OUT`                                                                                                                                                         |
| `body`       | text        | no   |                     | 1 to 4096 characters                                                                                                                                                  |
| `sent_by`    | uuid        | yes  |                     | the member who replied; references `profiles`, set null                                                                                                               |
| `client_key` | uuid        | yes  |                     | a reply's key from its draft (`OUT`); `unique (chat_id, client_key)`                                                                                                  |
| `pending`    | boolean     | no   | `false`             | a reply saved before it is sent, until `confirm_chat_reply` records Meta's answer; one left pending (a timeout) may have reached the customer and is never sent again |
| `created_at` | timestamptz | no   | `now()`             |                                                                                                                                                                       |

### cart_handoffs

Added by `20261225120000_cart_handoffs.sql` (P7-B PR 26). One "Review and pay" link from a WhatsApp chat: written by
`apply_chat_turn`, read once by `claim_cart_handoff`. Purged a day after it expires by `purge-cart-handoffs` (21:52
UTC). The chat and the number are personal: never in a response, a log or an event payload.

| Column         | Type        | Null | Default             | Notes                                                               |
| -------------- | ----------- | ---- | ------------------- | ------------------------------------------------------------------- |
| `id`           | uuid        | no   | `gen_random_uuid()` | primary key; the client's `handoffId`                               |
| `token_hash`   | text        | no   |                     | unique; the token's SHA-256, 64 hex characters                      |
| `store_id`     | uuid        | no   |                     | references `stores (id)` on delete cascade                          |
| `chat_id`      | uuid        | no   |                     | references `whatsapp_chats (id)` on delete cascade; server only     |
| `sender_phone` | text        | yes  |                     | 6 to 20 digits, the number the chat wrote from; server only         |
| `items`        | jsonb       | no   |                     | `[{ itemId, quantity }]`, 1 to 100 entries, never a price           |
| `expires_at`   | timestamptz | no   |                     | later than `created_at`; 30 minutes after it (the API)              |
| `read_at`      | timestamptz | yes  |                     | set by the one claim                                                |
| `order_id`     | uuid        | yes  |                     | the order it became; no foreign key (`reset_demo_orders` truncates) |
| `created_at`   | timestamptz | no   | `now()`             |                                                                     |

## Triggers

| Trigger                                                                                  | On                                                                                                                                                                                                                                                                                                                                                                               | Function                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orders_set_updated_at`                                                                  | before update on `orders`, each row                                                                                                                                                                                                                                                                                                                                              | `set_updated_at()`                                                                                                                                                                                        |
| `site_settings_set_updated_at`                                                           | before update on `site_settings`, each row                                                                                                                                                                                                                                                                                                                                       | `set_updated_at()`                                                                                                                                                                                        |
| `feature_flags_set_updated_at`                                                           | before update on `feature_flags`, each row                                                                                                                                                                                                                                                                                                                                       | `set_updated_at()`                                                                                                                                                                                        |
| `on_auth_user_created`                                                                   | after insert on `auth.users`                                                                                                                                                                                                                                                                                                                                                     | `handle_new_user()`                                                                                                                                                                                       |
| `on_auth_user_email_changed`                                                             | after update of `email` on `auth.users`, when the email changed                                                                                                                                                                                                                                                                                                                  | `handle_user_email_change()`                                                                                                                                                                              |
| `on_auth_user_phone_confirmed`                                                           | after update of `phone`, `phone_confirmed_at` on `auth.users`, when `phone_confirmed_at` is set and one of them changed                                                                                                                                                                                                                                                          | `handle_phone_confirmed()`                                                                                                                                                                                |
| `site_settings_audit`                                                                    | after update on `site_settings`, each row                                                                                                                                                                                                                                                                                                                                        | `audit_row_change('site_settings.changed', '*')`                                                                                                                                                          |
| `menu_item_costs_audit`, `modifier_option_costs_audit`, `store_expenses_audit`           | after insert or update on each, each row (`item_cost.set`, `option_cost.set`, `expense.changed`)                                                                                                                                                                                                                                                                                 |
| `orders_audit`                                                                           | after update of `status` on `orders`, each row                                                                                                                                                                                                                                                                                                                                   | `audit_row_change('order.status_changed', 'status')`                                                                                                                                                      |
| `profiles_audit`                                                                         | after update of `role` on `profiles`, each row                                                                                                                                                                                                                                                                                                                                   | `audit_row_change('profile.role_changed', 'role')`                                                                                                                                                        |
| `menu_items_audit`                                                                       | after insert, or update of `name`, `price_paise`, `is_available`, `image_url`, `category`, `description`, `diet`, `archived_at`, `is_popular`, `sort_order` on `menu_items`, each row (never `stock_quantity`; not `image_variants`, derived from `image_url`)                                                                                                                   | `audit_row_change('menu_item.changed', <those columns>)`                                                                                                                                                  |
| `menu_items_changed_on_insert`, `menu_items_changed_on_update`                           | after insert / after update on `menu_items`, each statement (transition tables)                                                                                                                                                                                                                                                                                                  | `menu_items_emit_changed()`: one `menu.changed` (`store`, `{ itemIds }`) per store whose rows changed in more than `stock_quantity` or `template_item_id`; actor and request id as for `audit_row_change` |
| `brands_set_updated_at`                                                                  | before update on `brands`, each row                                                                                                                                                                                                                                                                                                                                              | `set_updated_at()`                                                                                                                                                                                        |
| `stores_set_updated_at`                                                                  | before update on `stores`, each row                                                                                                                                                                                                                                                                                                                                              | `set_updated_at()`                                                                                                                                                                                        |
| `brands_audit`                                                                           | after update on `brands`, each row                                                                                                                                                                                                                                                                                                                                               | `audit_row_change('brand.changed', '*')`                                                                                                                                                                  |
| `stores_changed`                                                                         | after update of `name`, `tagline`, `description`, `area`, `address_line`, `contact_phone`, `status` on `stores`, each row                                                                                                                                                                                                                                                        | `stores_emit_changed()` (`store.changed` event)                                                                                                                                                           |
| `stores_settings_audit`                                                                  | after update of every settings column (`max_quantity_per_item`, `low_stock_threshold`, `staff_order_list_limit`, `last_order_minutes_before_close`, `staff_can_edit_stock`, `prep_group_minutes`, the six `eta_*`, `acceptance_mode`, `acceptance_timeout_seconds`, `sla_buffer_minutes`, `banner_auto_off`, `pickup_window_minutes`, `allow_order_notes`) on `stores`, each row | `audit_row_change('store_settings.changed', …)`                                                                                                                                                           |
| `store_schedule_exceptions_audit`                                                        | after insert, update or delete on `store_schedule_exceptions`, each row                                                                                                                                                                                                                                                                                                          | `audit_row_change('schedule_exception.changed', …)`                                                                                                                                                       |
| `stores_audit`                                                                           | after update of `name`, `slug`, `status`, `is_open`, `area`, `address_line`, `contact_phone`, `timezone`, `accepting_orders`, `paused_until`, `pause_reason`, `tagline`, `description` on `stores`, each row (its audit row has `store_id = stores.id`)                                                                                                                          | `audit_row_change('store.changed', …)`                                                                                                                                                                    |
| `store_invites_audit`                                                                    | after insert or update or delete on `store_invites`, each row (`invite.changed`: `role`, `email`, `accepted_at`, `revoked_at`; never `token_hash`)                                                                                                                                                                                                                               | `audit_row_change('invite.changed', 'role', 'email', 'accepted_at', 'revoked_at')`                                                                                                                        |
| `brand_invites_audit`                                                                    | after insert or update or delete on `brand_invites`, each row (`brand_invite.changed`: `brand_id`, `email`, `accepted_at`, `revoked_at`; never `token_hash`)                                                                                                                                                                                                                     |
| `store_memberships_audit`                                                                | after insert or update or delete on `store_memberships`, each row (`membership.changed`: `user_id`, `store_id`, `role`)                                                                                                                                                                                                                                                          | `audit_row_change('membership.changed', 'user_id', 'store_id', 'role')`                                                                                                                                   |
| `feature_flags_audit`                                                                    | after update on `feature_flags`, each row                                                                                                                                                                                                                                                                                                                                        | `audit_row_change('feature_flag.changed', '*')`                                                                                                                                                           |
| `fake_gateway_orders_set_updated_at`                                                     | before update on `fake_gateway_orders`, each row                                                                                                                                                                                                                                                                                                                                 |
| `audit_log_no_change`                                                                    | before update or delete on `audit_log`, each row                                                                                                                                                                                                                                                                                                                                 | `audit_log_append_only()`                                                                                                                                                                                 |
| `audit_log_no_truncate`                                                                  | before truncate on `audit_log`, each statement                                                                                                                                                                                                                                                                                                                                   | `audit_log_append_only()`                                                                                                                                                                                 |
| `ledger_transactions_no_change`, `ledger_entries_no_change`, `ledger_accounts_no_change` | before update or delete on `ledger_transactions` / `ledger_entries` / `ledger_accounts`, each row (`ledger_append_only()`)                                                                                                                                                                                                                                                       |
| `ledger_transactions_no_truncate`, `ledger_entries_no_truncate`                          | before truncate on `ledger_transactions` / `ledger_entries`, each statement; only `reset_demo_orders()` disables them, inside its transaction                                                                                                                                                                                                                                    |
| `payments_set_updated_at`                                                                | before update on `payments`, each row; `set_updated_at()`                                                                                                                                                                                                                                                                                                                        |
| `refunds_set_updated_at`                                                                 | before update on `refunds`, each row; `set_updated_at()`                                                                                                                                                                                                                                                                                                                         |
| `cancellation_policies_keep_versions`                                                    | before update on `cancellation_policies`, each row                                                                                                                                                                                                                                                                                                                               | `cancellation_policies_keep_versions()`: only retiring the active row and clearing `created_by`                                                                                                           |
| `cancellation_policies_audit`                                                            | after insert on `cancellation_policies`, each row                                                                                                                                                                                                                                                                                                                                | `audit_row_change('cancellation_policy.changed', 'version', 'template', 'rules', 'summary')`                                                                                                              |
| `complaints_audit`                                                                       | after insert or update on `complaints`, each row                                                                                                                                                                                                                                                                                                                                 | `audit_row_change('complaint.changed', …)`                                                                                                                                                                |
| `store_reviews_audit`                                                                    | after insert or update on `store_reviews`, each row                                                                                                                                                                                                                                                                                                                              | `audit_row_change('review.changed', 'status')`                                                                                                                                                            |
| `store_reviews_set_updated_at`                                                           | before update on `store_reviews`, each row                                                                                                                                                                                                                                                                                                                                       | `set_updated_at()`                                                                                                                                                                                        |
| `orders_analytics_day_moved`                                                             | after update of `business_date` on `orders`, when a day changes to another: marks both days, and the customer's next paid day after the earlier one, in `analytics_dirty`                                                                                                                                                                                                        |
| `order_windows_audit`                                                                    | after insert or update on `order_windows`, each row; `audit_row_change()` writes `order_window.changed` rows for the name, weekdays, day, open, cutoff and pickup times, caps, `allow_*` flags and `deleted_at`                                                                                                                                                                  |
| `order_window_runs_audit`                                                                | after update on `order_window_runs`, each row; `audit_row_change()` writes `order_window_run.changed` rows for the day, the four instants and `skipped`; the daily job inserts runs unaudited                                                                                                                                                                                    |
| `announcements_audit`                                                                    | after insert or update on `announcements`, each row; `audit_row_change()` writes `announcement.changed` rows for the kind, title, body, photo, item, position, times and `deleted_at`                                                                                                                                                                                            |
| `announcements_enforce_limit`                                                            | before insert or update on `announcements`, each row; the live-slide cap above                                                                                                                                                                                                                                                                                                   |

## Functions

All functions set `search_path = ''` and use schema-qualified names. Each call is one transaction, so a function that
raises leaves nothing behind. Expected failures are raised with `message` = an API error code and `detail` = a JSON
object (SQLSTATE `P0001`). How the API maps them is in [API.md](API.md#database-errors-p0001).

| Function                                                                                                                                                    | Language     | Security                  | Returns                                             | Called by                                                                                                                                                                                                                                                                                         | `EXECUTE` granted to                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `set_updated_at()`                                                                                                                                          | plpgsql      | invoker                   | trigger                                             | `orders_set_updated_at`, `site_settings_set_updated_at`, `feature_flags_set_updated_at`                                                                                                                                                                                                           | nobody                                                                   |
| `handle_new_user()`                                                                                                                                         | plpgsql      | definer                   | trigger                                             | `on_auth_user_created`                                                                                                                                                                                                                                                                            | nobody                                                                   |
| `handle_user_email_change()`                                                                                                                                | plpgsql      | definer                   | trigger                                             | `on_auth_user_email_changed`                                                                                                                                                                                                                                                                      | nobody                                                                   |
| `mark_email_verified(...)`                                                                                                                                  | plpgsql      | definer                   | boolean                                             | `auth.service.verifyEmail`                                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `handle_phone_confirmed()`                                                                                                                                  | plpgsql      | definer                   | trigger                                             | `on_auth_user_phone_confirmed`                                                                                                                                                                                                                                                                    | nobody                                                                   |
| `hook_before_user_created(jsonb)`                                                                                                                           | plpgsql      | invoker                   | jsonb                                               | Supabase Auth's `before_user_created` hook                                                                                                                                                                                                                                                        | `supabase_auth_admin`                                                    |
| `profile_name(text, text)`                                                                                                                                  | plpgsql      | invoker                   | text                                                | `handle_new_user()`, `20261103173300_profile_name_bounds.sql`                                                                                                                                                                                                                                     | nobody                                                                   |
| `profile_phone(text)`                                                                                                                                       | sql          | invoker                   | text                                                | `handle_new_user()`, `20261103173300_profile_name_bounds.sql`                                                                                                                                                                                                                                     | nobody                                                                   |
| `price_order_line(...)`                                                                                                                                     | plpgsql      | invoker                   | jsonb                                               | `place_order` (each line)                                                                                                                                                                                                                                                                         | `service_role`                                                           |
| `create_checkout(...)`                                                                                                                                      | plpgsql      | invoker                   | uuid                                                | `checkout.service` (`POST /checkout`)                                                                                                                                                                                                                                                             | `service_role`                                                           |
| `abandon_checkout(...)`                                                                                                                                     | plpgsql      | invoker                   | boolean                                             | `expire_holds`; `checkout.service` (`POST /orders/:id/abandon`, a failed provider call)                                                                                                                                                                                                           | `service_role`                                                           |
| `attach_payment(...)`                                                                                                                                       | plpgsql      | definer                   | uuid                                                | `checkout.service` (`POST /checkout`)                                                                                                                                                                                                                                                             | `service_role`                                                           |
| `confirm_payment(...)`                                                                                                                                      | plpgsql      | definer                   | order_status                                        | `payment.service.confirmPaidOrder`                                                                                                                                                                                                                                                                | `service_role`                                                           |
| `mark_payment_failed(...)`                                                                                                                                  | plpgsql      | definer                   | boolean                                             | `payment.service.confirmPaidOrder`                                                                                                                                                                                                                                                                | `service_role`                                                           |
| `give_pickup_token(uuid, uuid)`                                                                                                                             | plpgsql      | invoker                   | text                                                | `confirm_payment`                                                                                                                                                                                                                                                                                 | nobody                                                                   |
| `request_refund(...)`                                                                                                                                       | plpgsql      | definer                   | uuid                                                | the transition functions (inside their own transaction), never a route                                                                                                                                                                                                                            | `service_role`                                                           |
| `cancel_order(...)`                                                                                                                                         | plpgsql      | definer                   | boolean                                             | `order.service.cancel` (a cancel)                                                                                                                                                                                                                                                                 | `service_role`                                                           |
| `delete_own_account(...)`                                                                                                                                   | plpgsql      | definer                   | boolean                                             | `auth.service.deleteAccount` (`DELETE /api/me`)                                                                                                                                                                                                                                                   | `service_role`                                                           |
| `accept_order(...)`, `reject_order(...)`, `expire_acceptance(...)`                                                                                          | plpgsql      | invoker, definer, invoker | boolean, boolean, integer                           | `order.service` (accept, reject), pg_cron `acceptance-deadlines`                                                                                                                                                                                                                                  |
| `return_order_stock(uuid)`                                                                                                                                  | plpgsql      | invoker                   | void                                                | `reject_order` (nobody may execute it)                                                                                                                                                                                                                                                            |
| `begin_refund_attempt(uuid)`                                                                                                                                | plpgsql      | definer                   | `refund_state`                                      | `payment.service.processRefund` (the `q_payments` job)                                                                                                                                                                                                                                            | `service_role`                                                           |
| `mark_refund_processed(uuid, text, jsonb, text)`                                                                                                            | plpgsql      | definer                   | boolean                                             | `processRefund`, `handlePaymentEvent`                                                                                                                                                                                                                                                             | `service_role`                                                           |
| `mark_refund_retry(uuid, text, boolean)`                                                                                                                    | plpgsql      | definer                   | `refund_state`                                      | `processRefund`                                                                                                                                                                                                                                                                                   | `service_role`                                                           |
| `expire_holds(...)`                                                                                                                                         | plpgsql      | invoker                   | integer                                             | `run_order_deadlines`                                                                                                                                                                                                                                                                             | `service_role`                                                           |
| `open_complaint(...)`, `answer_complaint(...)`                                                                                                              | plpgsql      | invoker                   | uuid, boolean                                       | `complaint.service`                                                                                                                                                                                                                                                                               | `service_role`                                                           |
| `submit_review(...)`                                                                                                                                        | plpgsql      | invoker                   | table (review_id, outcome)                          | `review.service`                                                                                                                                                                                                                                                                                  | `service_role`                                                           |
| `recount_rating(...)`                                                                                                                                       | plpgsql      | invoker                   | void                                                | `submit_review`, `report_review`, `moderate_review`                                                                                                                                                                                                                                               | `service_role`                                                           |
| `report_review(...)`, `moderate_review(...)`                                                                                                                | plpgsql      | invoker                   | boolean                                             | `review.service`                                                                                                                                                                                                                                                                                  |                                                                          |
| `escalate_complaints(...)`                                                                                                                                  | plpgsql      | invoker                   | integer                                             | pg_cron `escalate-complaints`                                                                                                                                                                                                                                                                     | `service_role`                                                           |
| `attach_complaint_photo(...)`                                                                                                                               | plpgsql      | invoker                   | boolean                                             | `complaint.service.completePhotoUpload`                                                                                                                                                                                                                                                           | `service_role`                                                           |
| `save_order_window(...)`                                                                                                                                    | plpgsql      | definer                   | uuid                                                | `orderWindow.service.saveOrderWindow`                                                                                                                                                                                                                                                             | `service_role`                                                           |
| `change_order_window_run(...)`                                                                                                                              | plpgsql      | invoker                   | boolean                                             | `orderWindow.service.changeOrderWindowRun`                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `delete_order_window(...)`                                                                                                                                  | plpgsql      | invoker                   | boolean                                             | `orderWindow.service.deleteOrderWindow`                                                                                                                                                                                                                                                           | `service_role`                                                           |
| `fill_order_window_runs(...)`                                                                                                                               | plpgsql      | invoker                   | integer                                             | pg_cron `fill-order-window-runs`; `save_order_window`                                                                                                                                                                                                                                             | `service_role`                                                           |
| `close_order_window_runs(...)`, `remind_order_window_pickups(...)`                                                                                          | plpgsql      | invoker                   | integer, integer                                    | pg_cron `order-window-close`, `order-window-remind`                                                                                                                                                                                                                                               |
| `transition_run_orders(...)`                                                                                                                                | plpgsql      | invoker                   | integer                                             | `preorder.service.transitionRun`                                                                                                                                                                                                                                                                  |
| `order_window_schedule(...)`, `order_window_snapshot(...)`, `order_window_instant(...)`, `order_window_minute(...)`                                         | sql          | invoker                   | table, jsonb, timestamptz, integer                  | the functions above, and the `order_windows` checks                                                                                                                                                                                                                                               | `service_role`                                                           |
| `trending_items(...)`                                                                                                                                       | sql          | invoker                   | table                                               | the banner's trending slide: per item, the distinct orders since `p_since` in `PLACED`, `PREPARING`, `READY` or `COLLECTED`, at least `p_min_orders`, most first, at most `p_limit`                                                                                                               | `service_role`                                                           |
| `user_top_items(p_user_id, p_store_id, p_limit, p_now)`                                                                                                     | sql          | invoker                   | table                                               | `usuals.service`: one customer's items in at least `usuals_min_orders` of their `COLLECTED` orders at the store in the last 90 days, ranked by `Σ exp(−age_days / usuals_half_life_days)`, those not buyable now (or at a store that is not `ACTIVE`) left out; `EXECUTE` for `service_role` only |
| `announcements_enforce_limit()`                                                                                                                             | plpgsql      | invoker                   | trigger                                             | the `announcements` cap                                                                                                                                                                                                                                                                           |                                                                          |
| `run_order_deadlines()`                                                                                                                                     | plpgsql      | invoker                   | void                                                | pg_cron `order-deadlines`                                                                                                                                                                                                                                                                         | nobody                                                                   |
| `purge_cron_history(...)`                                                                                                                                   | sql          | invoker                   | integer                                             | pg_cron `purge-cron-history`                                                                                                                                                                                                                                                                      | nobody                                                                   |
| `update_order_status(...)`                                                                                                                                  | plpgsql      | invoker                   | boolean                                             | `order.service.updateOrderStatus`                                                                                                                                                                                                                                                                 | `service_role`                                                           |
| `rebuild_store_day(...)`, `analytics_day_orders(...)`                                                                                                       | plpgsql, sql | invoker                   | void, setof `orders`                                | the sweep, the nightly run                                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `rebuild_dirty_days(...)`, `rebuild_yesterday(...)`                                                                                                         | plpgsql      | invoker                   | integer                                             | pg_cron `analytics-rebuild`, `analytics-nightly`                                                                                                                                                                                                                                                  | `service_role`                                                           |
| `mark_analytics_order(...)`, `mark_analytics_dirty(...)`                                                                                                    | sql          | invoker                   | void, integer                                       | `jobs/analytics.ts`, `scripts/analytics-backfill.ts`                                                                                                                                                                                                                                              | `service_role`                                                           |
| `analytics_store_items(...)`, `analytics_store_hours(...)`, `analytics_store_payouts(...)`, `analytics_vendor_balance(...)`, `analytics_brand_summary(...)` | sql          | invoker                   | setof rows, bigint                                  | `analytics.service`                                                                                                                                                                                                                                                                               | `service_role`                                                           |
| `reset_demo_orders()`                                                                                                                                       | plpgsql      | definer                   | void                                                | `server/scripts/seed.ts`, the test helpers                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `emit_event(...)`                                                                                                                                           | plpgsql      | definer                   | uuid                                                | `create_checkout`, `confirm_payment`, `request_refund`, `update_order_status`, `accept_store_invite`, `menu_items_emit_changed`, `stores_emit_changed`                                                                                                                                            | `service_role`                                                           |
| `accept_store_invite(...)`                                                                                                                                  | plpgsql      | invoker                   | `store_memberships`                                 | `team.service.acceptInvite`                                                                                                                                                                                                                                                                       | `service_role`                                                           |
| `create_brand(...)`                                                                                                                                         | plpgsql      | invoker                   | uuid                                                | `adminBrand.service.createBrand`                                                                                                                                                                                                                                                                  | `service_role`                                                           |
| `create_brand_invite(...)`                                                                                                                                  | plpgsql      | invoker                   | `brand_invites`                                     | `adminBrand.service.createOwnerInvite`                                                                                                                                                                                                                                                            | `service_role`                                                           |
| `accept_brand_invite(...)`                                                                                                                                  | plpgsql      | invoker                   | `brands`                                            | `team.service.acceptOwnerInvite`                                                                                                                                                                                                                                                                  | `service_role`                                                           |
| `set_store_hours(...)`                                                                                                                                      | plpgsql      | definer                   | boolean                                             | `storeHours.service.setStoreHours`                                                                                                                                                                                                                                                                | `service_role`                                                           |
| `lock_store_menu(...)`                                                                                                                                      | plpgsql      | invoker                   | void                                                | `reorder_menu`, `set_menu_availability`                                                                                                                                                                                                                                                           | `service_role`                                                           |
| `reorder_menu(...)`                                                                                                                                         | plpgsql      | invoker                   | void                                                | `menu.service.reorderMenu`                                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `set_menu_availability(...)`                                                                                                                                | plpgsql      | invoker                   | integer                                             | `menu.service.setAvailability`                                                                                                                                                                                                                                                                    | `service_role`                                                           |
| `adjust_stock(...)`                                                                                                                                         | plpgsql      | invoker                   | integer                                             | `stock.service.adjustStock`                                                                                                                                                                                                                                                                       | `service_role`                                                           |
| `push_template_items(...)`                                                                                                                                  | plpgsql      | invoker                   | integer                                             | `brand.service.pushTemplate`                                                                                                                                                                                                                                                                      | `service_role`                                                           |
| `save_modifier_group(...)`                                                                                                                                  | plpgsql      | invoker                   | uuid                                                | `modifier.service.saveModifierGroup`                                                                                                                                                                                                                                                              | `service_role`                                                           |
| `archive_modifier_group(...)`                                                                                                                               | plpgsql      | invoker                   | void                                                | `modifier.service.archiveModifierGroup`                                                                                                                                                                                                                                                           | `service_role`                                                           |
| `set_item_modifier_groups(...)`                                                                                                                             | plpgsql      | invoker                   | boolean                                             | `modifier.service.setItemModifierGroups`                                                                                                                                                                                                                                                          | `service_role`                                                           |
| `copy_template_modifiers(uuid[], boolean)`                                                                                                                  | plpgsql      | invoker                   | `uuid[]`                                            | `create_store_from_template`, `push_template_items`                                                                                                                                                                                                                                               | none                                                                     |
| `set_store_status(...)`                                                                                                                                     | plpgsql      | invoker                   | `text[]`                                            | `store.service.setStoreStatus`                                                                                                                                                                                                                                                                    | `service_role`                                                           |
| `store_publish_missing(uuid)`                                                                                                                               | sql          | invoker                   | `text[]`                                            | `store.service.getManagedStore`, `set_store_status`                                                                                                                                                                                                                                               | `service_role`                                                           |
| `media_upload_shown(...)`                                                                                                                                   | sql          | invoker                   | boolean                                             | `media.service.uploadShown` (the sweep's re-check)                                                                                                                                                                                                                                                | `service_role`                                                           |
| `media_sweep_candidates(...)`                                                                                                                               | sql          | invoker                   | table                                               | `media.service.sweepCandidates` (the worker's sweep)                                                                                                                                                                                                                                              | `service_role`                                                           |
| `finish_media_upload(...)`                                                                                                                                  | plpgsql      | invoker                   | boolean                                             | `media.service.finishUpload` (the worker)                                                                                                                                                                                                                                                         | `service_role`                                                           |
| `complete_media_upload(...)`                                                                                                                                | plpgsql      | invoker                   | boolean                                             | `media.service.completeUpload`                                                                                                                                                                                                                                                                    | `service_role`                                                           |
| `stores_emit_changed()`                                                                                                                                     | plpgsql      | invoker                   | trigger                                             | `stores_changed`                                                                                                                                                                                                                                                                                  | nobody                                                                   |
| `pause_store(...)`                                                                                                                                          | plpgsql      | invoker                   | boolean                                             | `storePause.service.pauseStore`                                                                                                                                                                                                                                                                   | `service_role`                                                           |
| `resume_store(...)`                                                                                                                                         | plpgsql      | invoker                   | boolean                                             | `storePause.service.resumeStore`                                                                                                                                                                                                                                                                  | `service_role`                                                           |
| `queue_read(...)`                                                                                                                                           | plpgsql      | definer                   | table                                               | the worker (P1 PR 03)                                                                                                                                                                                                                                                                             | `service_role`                                                           |
| `queue_delete(...)`                                                                                                                                         | sql          | definer                   | boolean                                             | the worker                                                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `queue_retry(...)`                                                                                                                                          | sql          | definer                   | void                                                | the worker                                                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `queue_dead_letter(...)`                                                                                                                                    | sql          | definer                   | boolean                                             | the worker                                                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `queue_metrics(text)`                                                                                                                                       | sql          | definer                   | table                                               | the worker's health report                                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `purge_domain_events(...)`                                                                                                                                  | sql          | invoker                   | integer                                             | pg_cron `purge-domain-events`                                                                                                                                                                                                                                                                     | `service_role`                                                           |
| `purge_fake_gateway_orders(...)`                                                                                                                            | sql          | invoker                   | integer                                             | pg_cron `purge-fake-gateway-orders`                                                                                                                                                                                                                                                               | `service_role`                                                           |
| `record_payment_event(...)`                                                                                                                                 | plpgsql      | definer                   | boolean                                             | `webhook.controller.receiveWebhook`                                                                                                                                                                                                                                                               | `service_role`                                                           |
| `purge_payment_events(...)`                                                                                                                                 | sql          | invoker                   | integer                                             | pg_cron `purge-payment-events`                                                                                                                                                                                                                                                                    | `service_role`                                                           |
| `create_notification(...)`                                                                                                                                  | plpgsql      | definer                   | boolean                                             | `notification.service.notifyOrderEvent`                                                                                                                                                                                                                                                           | `service_role`                                                           |
| `purge_notifications(...)`                                                                                                                                  | sql          | invoker                   | integer                                             | pg_cron `purge-notifications`                                                                                                                                                                                                                                                                     | `service_role`                                                           |
| `record_whatsapp_event(...)`                                                                                                                                | plpgsql      | invoker                   | text                                                | `whatsapp.service.receiveWebhook`                                                                                                                                                                                                                                                                 | `service_role`                                                           |
| `purge_whatsapp_events(...)`                                                                                                                                | sql          | invoker                   | integer                                             | pg_cron `purge-whatsapp-events`                                                                                                                                                                                                                                                                   | `service_role`                                                           |
| `purge_whatsapp_messages(...)`                                                                                                                              | sql          | invoker                   | integer                                             | pg_cron `purge-whatsapp-messages`                                                                                                                                                                                                                                                                 | `service_role`                                                           |
| `claim_cart_handoff(...)`                                                                                                                                   | plpgsql      | invoker                   | table (id, store_id, store_slug, store_name, items) | `POST /api/cart-handoffs/claim`                                                                                                                                                                                                                                                                   |
| `link_whatsapp_from_order(...)`                                                                                                                             | plpgsql      | invoker                   | text                                                | `POST /api/orders/:id/whatsapp-link`                                                                                                                                                                                                                                                              |
| `purge_cart_handoffs(...)`                                                                                                                                  | sql          | invoker                   | integer                                             | pg_cron `purge-cart-handoffs`                                                                                                                                                                                                                                                                     |
| `hand_back_chats(...)`                                                                                                                                      | sql          | invoker                   | integer                                             | pg_cron `hand-back-chats`                                                                                                                                                                                                                                                                         | `service_role`                                                           |
| `apply_chat_turn(...)`                                                                                                                                      | plpgsql      | invoker                   | text                                                | `whatsappChat.service.chatTurn` (worker)                                                                                                                                                                                                                                                          | `service_role`                                                           |
| `confirm_chat_reply(...)`                                                                                                                                   | plpgsql      | invoker                   | void                                                | `whatsappChat.service.replyToChat`                                                                                                                                                                                                                                                                | `service_role`                                                           |
| `link_whatsapp(...)`                                                                                                                                        | plpgsql      | invoker                   | text                                                | `whatsapp.service.handleInbound` (worker)                                                                                                                                                                                                                                                         | `service_role`                                                           |
| `claim_whatsapp_send(...)`                                                                                                                                  | plpgsql      | invoker                   | text                                                | `whatsapp.service.sendWhatsAppNotification` (worker)                                                                                                                                                                                                                                              | `service_role`                                                           |
| `release_whatsapp_send(...)`                                                                                                                                | plpgsql      | invoker                   | void                                                | `whatsapp.service.sendWhatsAppNotification` (worker), on a refusal Meta confirmed                                                                                                                                                                                                                 | `service_role`                                                           |
| `forget_whatsapp_on_delete()`                                                                                                                               | plpgsql      | invoker                   | trigger                                             | `profiles_forget_whatsapp` (before `update of deleted_at`)                                                                                                                                                                                                                                        | none                                                                     |
| `fake_gateway_refund(...)`                                                                                                                                  | plpgsql      | invoker                   | jsonb                                               | `integrations/payments/fake.ts` (`refund`)                                                                                                                                                                                                                                                        | `service_role`                                                           |
| `audit_row_change()`                                                                                                                                        | plpgsql      | definer                   | trigger                                             | the `*_audit` triggers                                                                                                                                                                                                                                                                            | nobody                                                                   |
| `audit_log_append_only()`                                                                                                                                   | plpgsql      | invoker                   | trigger                                             | `audit_log_no_change`, `_no_truncate`                                                                                                                                                                                                                                                             | nobody                                                                   |
| `ledger_append_only()`                                                                                                                                      | plpgsql      | invoker                   | trigger                                             | `ledger_*_no_change`, `ledger_*_no_truncate`                                                                                                                                                                                                                                                      | nobody                                                                   |
| `post_journal(...)`                                                                                                                                         | plpgsql      | definer                   | uuid                                                | `confirm_payment`, `request_refund`, `mark_refund_processed`                                                                                                                                                                                                                                      | `service_role`                                                           |
| `ledger_integrity()`                                                                                                                                        | sql          | invoker                   | table                                               | `server/test/api/ledger.test.ts` and the money tests; the reconciler (P5 PR 21)                                                                                                                                                                                                                   | `service_role`                                                           |
| `cancellation_policies_keep_versions()`                                                                                                                     | plpgsql      | invoker                   | trigger                                             | `cancellation_policies_keep_versions`                                                                                                                                                                                                                                                             | nobody                                                                   |
| `set_cancellation_policy(...)`                                                                                                                              | plpgsql      | definer                   | integer                                             | `policy.service.setCancellationPolicy`, `create_store_from_template`                                                                                                                                                                                                                              | `service_role`                                                           |
| `business_date(timestamptz, text)`                                                                                                                          | sql          | invoker                   | date                                                | `give_pickup_token`                                                                                                                                                                                                                                                                               | `service_role`                                                           |
| `next_pickup_token(uuid, date)`                                                                                                                             | plpgsql      | invoker                   | text                                                | `give_pickup_token`                                                                                                                                                                                                                                                                               | `service_role`                                                           |
| `collect_order(...)`                                                                                                                                        | plpgsql      | invoker                   | text                                                | `order.service.updateOrderStatus` (to `COLLECTED`)                                                                                                                                                                                                                                                | `service_role`                                                           |
| `reveal_customer_phone(...)`                                                                                                                                | plpgsql      | definer                   | text                                                | `order.service.revealCustomerPhone` (writes the `order.phone_revealed` audit row)                                                                                                                                                                                                                 | `service_role`                                                           |
| `post_order_settled(uuid)`, `expire_order(...)`                                                                                                             | plpgsql      | invoker                   | boolean                                             | `collect_order`, `expire_pickup_windows` (never a route)                                                                                                                                                                                                                                          | `service_role`                                                           |
| `detect_sla_breaches(...)`, `expire_pickup_windows(...)`                                                                                                    | plpgsql      | invoker                   | integer                                             | pg_cron `sla-breaches`, `pickup-windows`                                                                                                                                                                                                                                                          | `service_role`                                                           |
| `queue_send_delayed(text, jsonb, integer)`                                                                                                                  | plpgsql      | definer                   | bigint                                              | `notification.service.schedulePickupReminder`                                                                                                                                                                                                                                                     | `notification.service.schedulePickupReminder` and `scheduleReviewPrompt` |
| `record_heartbeat(text, text, text[])`                                                                                                                      | sql          | invoker                   | void                                                | `utils/heartbeat.ts`, every 30 s from the API and the worker                                                                                                                                                                                                                                      | `service_role`                                                           |
| `processes_handle(text[], interval)`                                                                                                                        | sql          | invoker                   | boolean                                             | the gated pg_cron commands `sla-breaches`, `pickup-windows`                                                                                                                                                                                                                                       | `service_role`                                                           |

### set_updated_at

Sets `new.updated_at := now()` and returns `new`.

### handle_new_user

Inserts a `profiles` row for the new `auth.users` row: `id`, `email`, and

- `name` = [`profile_name`](#profile_name-and-profile_phone)(`raw_user_meta_data ->> 'name'`, email);
- `phone` = [`profile_phone`](#profile_name-and-profile_phone)(`raw_user_meta_data ->> 'phone'`).

`role` takes its default, `CUSTOMER`. The API passes name and phone as `user_metadata` in `auth.admin.createUser`.
A user created elsewhere (the dashboard) also gets a `CUSTOMER` profile, with the same bounds: the metadata is never
copied as it came. Direct sign-up with the publishable key is off (see
[PERMISSIONS.md](PERMISSIONS.md#sign-ups)).

### profile_name and profile_phone

Immutable helpers (`search_path = ''`, `EXECUTE` revoked from `public`, `anon` and `authenticated`) that hold the
API's rules once, for the trigger and for the clean-up in `20261103173300_profile_name_bounds.sql`.

- `profile_name(p_name, p_email)` (plpgsql): removes control characters from the name and trims it. A result shorter
  than 2 falls back to the email's local part, then to `'Customer'`; then it is cut to 60 (`LIMITS.nameMax`) and
  trimmed again. Lengths are UTF-16 units, as the API and the forms count them (an emoji is 2), and the cut never
  leaves half of a surrogate pair. The floor here is 1, not the API's 2: a one-letter local part is still a name.
  `profiles_name_length` counts the same units inline (a check calling a function would need `EXECUTE` for every
  role that writes `profiles`).
- `profile_phone(p_phone)`: removes spaces, dashes and brackets; a bare 10-digit result is an Indian number and gets
  `+91` (`20261222090000_phone_verification.sql`, the same rule as `phoneField`); otherwise it returns the result when it
  is an optional `+` and 10 to 15 digits (`LIMITS.phoneDigits`), else `null`.

The migration first rewrote legacy rows outside the bounds with these functions, then added the two checks on
`profiles`.

### handle_user_email_change

Copies the new email to `profiles.email` for that user. It sets `email_verified_at = now()` only when the update
completes the pending change (`old.email_change = new.email`): Supabase Auth writes it after the codes sent to the old
and the new inbox are both entered, so the new inbox is proved. An address set any other way (an admin, or a project
that applies changes without codes) moves but is left unverified. It sets
`app.actor` to the user and emits `account.email_changed` (no address in the payload: `domain_events` is kept for
years).

### mark_email_verified

`mark_email_verified(p_user_id, p_email, p_method, p_actor, p_request_id)`, security definer, `EXECUTE` for
`service_role` only. Called by `auth.service.verifyEmail` after the API checked the token's proof
([PERMISSIONS.md](PERMISSIONS.md#email-proof)). It sets `app.actor` and `app.request_id`, then sets
`profiles.email_verified_at = now()` where it is null and `lower(email) = lower(p_email)`, and emits
`account.email_verified` with `{ method: 'otp' }` (no address). It returns `true`, or `false` (nothing changed) for a
repeat or an address that is no longer the profile's; the API answers a `false` with `EMAIL_PROOF_INVALID`. P0001
messages: none. It does no password or session work.

### handle_phone_confirmed

`handle_phone_confirmed()`, plpgsql, security definer, `EXECUTE` revoked from `public`, `anon`, `authenticated`
(`20261222090000_phone_verification.sql`, P15 part 07). The trigger `on_auth_user_phone_confirmed` runs it after an
update of `phone` or `phone_confirmed_at` on `auth.users` that leaves `phone_confirmed_at` set: Supabase Auth's own
code check (`verifyOtp` type `phone_change`, or a sign-in by phone) is what proves the number, so nothing depends on the
browser finishing. It sets `app.actor` to the user, copies the number to `profiles.phone` with the `+` Supabase
Auth leaves off, sets `phone_verified_at = phone_confirmed_at` and emits `account.phone_verified` with
`{ method: 'whatsapp' }` (no number: `domain_events` outlive the profile). An `ADMIN` and a profile with `deleted_at` set
are not written (an admin never verifies a phone, [PERMISSIONS.md](PERMISSIONS.md#phone-verification)). It raises nothing
(no P0001). No account is created by phone: `hook_before_user_created` refuses it. One person, one phone is held by
Supabase Auth's own uniqueness of `auth.users.phone`, the Send SMS hook's `PHONE_TAKEN` check
([API.md](API.md#whatsapp)), and this function: it takes `link_whatsapp`'s advisory lock on the number and raises `PHONE_TAKEN` when
another non-admin profile proved the number meanwhile (a WhatsApp link), so Supabase Auth's confirmation rolls back
with it and the two writers of a proved number decide one at a time.

### forget_unproved_auth_phone

`forget_unproved_auth_phone()`, plpgsql, security definer, `EXECUTE` revoked from `public`, `anon`, `authenticated`
(`20261222090000_phone_verification.sql`). The trigger `profiles_forget_unproved_auth_phone` runs it after an update
of `profiles.phone` that changed the number and left `phone_verified_at` null (`PATCH /api/me`, kept for deployed
clients): it clears `auth.users.phone`, `phone_confirmed_at` and `phone_change` when Supabase Auth holds another
number, so the old number is no longer a way in by code. It takes that `auth.users` row with `skip locked`: Supabase Auth
holds it only while confirming a new number, which then locks the profile, so waiting would deadlock. A number proved by its code arrives through
`handle_phone_confirmed` with `phone_verified_at` set and is left alone. There is no partial unique index on `profiles.phone`.

### handle_google_identity

`handle_google_identity()`, plpgsql, security definer, `EXECUTE` revoked from `public`, `anon`, `authenticated`. The
trigger `on_auth_identity_google` runs it after each insert on `auth.identities` where `provider = 'google'`. When
the identity's `identity_data.email_verified` is true and its address is the profile's, it sets
`profiles.email_verified_at` (where null) and emits `account.email_verified` with `{ method: 'google' }`. If the
account also holds an `email` identity (a password), it also sets `auth.users.encrypted_password = null`, removes a
confirmed number (`phone`, `phone_confirmed_at`, `phone_change` on `auth.users`, and `profiles.phone_verified_at`;
redefined in `20261222090000_phone_verification.sql`, since a confirmed number signs in by code), deletes every
`auth.sessions` row of the user and emits `account.secured` (no payload). The Google session is issued after the
identity row, so it survives. It all runs in the linking transaction, so the takeover defense does not depend on the
browser finishing `/auth/callback`. It raises nothing (no P0001).

### hook_before_user_created

`hook_before_user_created(event jsonb)`, plpgsql, stable, `EXECUTE` for `supabase_auth_admin` only (revoked from
`public`, `anon`, `authenticated`). Supabase Auth's `before_user_created` hook (`[auth.hook.before_user_created]` in
`server/supabase/config.toml`). It returns `{}` when `event.user.app_metadata.provider` is `google` and otherwise a
403 error ('Sign up on the KhaNha website, or continue with Google.', since `20261222120000_rename_signup_message.sql`), so opening sign-up for Google does not open
it for email, phone or magic-link sign-ups. `POST /api/auth/register` is unaffected: `auth.admin.createUser` runs no
hook. It raises nothing (no P0001).

### price_order_line

`price_order_line(p_store_id, p_menu_item_id, p_item_name, p_base_paise, p_option_ids uuid[], p_enabled) returns
jsonb` (plpgsql, stable, invoker, `service_role` only; called by `create_checkout` for each line, P3 PR 13b): the line's
`{ unit, applied: [{ option_id, group_name, option_name, price_delta_paise }] }`, by `domain/pricing.ts`'s rules in the
same order (the shared case table `server/test/setup/modifierCases.ts` runs through both): with `p_enabled` false, the
item's price, and any option is `MODIFIER_INVALID`; otherwise an option twice, not in a live group of the item, or not
available is `MODIFIER_INVALID`; per group in the item's order (link, then group `sort_order`, then id) a required
group left empty takes its available defaults (at most `max_select`), over `max_select` is `MODIFIER_INVALID` and
under `min_select` `MODIFIER_REQUIRED`; a total below zero is `MODIFIER_INVALID`. Every refusal carries
`{ menuItemId, name, group? }`. `create_checkout` stores `unit` as the line's `unit_price_paise` (compared with the price
charged), the item's price as `base_unit_price_paise`, and `applied` as `order_item_modifiers` rows in that order
(`position`). Stock is still taken per item, across all its lines.

### place_order

Dropped by `20261220100400_drop_place_order.sql` (P5 PR 13): it placed an order as paid with no payment, and its one
caller, `POST /api/orders`, is gone. Every order is made by [create_checkout](#create_checkout) and paid through
[confirm_payment](#confirm_payment). The steps below are the body `create_checkout` runs (it was `place_order`'s body,
moved there in `20261201094709_checkout_holds.sql`), with the changes listed under `create_checkout`: the order is
inserted `PENDING_PAYMENT` and step 5 emits `order.checkout_started`. A guard
(`server/test/unit/retired-routes.safe.test.ts`) fails if any source file names `place_order` again.

The API has already checked every line and priced it. The function prices them itself, from
`menu_items.price_paise` plus each line's modifiers through `price_order_line()` (P3.2, below), and each line's
`unit_price_paise` is the price the API charged: a line whose price has changed since refuses the order (step 3), so
nothing is stored at a price other than the one charged. A line without `unit_price_paise` is refused the same way (PR 09 let it through for the pre-paise API, which no longer runs), and
any other key in a line (a rupee `unit_price`) is ignored. It first sets `app.actor` and `app.request_id` for the
transaction (`set_config(..., true)`; the audit trigger reads them). Then:

0. With a `p_idempotency_key`: takes `pg_advisory_xact_lock` on a hash of `(user_id, key)` (held until the
   transaction ends, so two simultaneous repeats run one after the other), then returns the id of the order this
   user already placed under that key, if any, without touching stock. The partial unique index is the backstop.
1. Reads `stores.status`, `is_open`, `accepting_orders` and `paused_until` for `p_store_id` with `for share` (a pause,
   a close or a suspension waits for this order, or this order sees it). A missing store or one not `ACTIVE` raises
   `NOT_FOUND` (no detail); a store paused at `now()` (`accepting_orders` false and `paused_until` null or in the
   future) raises `STORE_PAUSED` with detail `{ storeId, pausedUntil }`; a closed one (`is_open` false) raises
   `STORE_CLOSED` with detail `{ storeId }`, in that order. The API checked all of this before charging; this settles
   a store that changed in between.
   Then loops over `p_lines` ordered by `menu_item_id`, so concurrent orders lock rows in the same order. For each
   line it runs `update menu_items set stock_quantity = stock_quantity - quantity where id = … and store_id = p_store_id and stock_quantity >= quantity`.
2. When no row was updated, it reads the item's `stock_quantity` and `is_available`:
   - row found with `is_available = false`: raises `ITEM_UNAVAILABLE` with detail `{ menuItemId, name, available: 0 }`
     (switched off is reported before too little stock, as the API's checks do);
   - row found with `null` stock: the item is not tracked, nothing to reserve;
   - otherwise (too few left, or the item does not exist or belongs to another store: the stock re-read and the pricing
     join in step 3 are limited to `store_id = p_store_id` too): raises `INSUFFICIENT_STOCK` with detail
     `{ menuItemId, name, available }`, where `available` is the stock left (0 when the item is missing).
3. Reads every line's `menu_items` row once (price, name, photo, category), so the total and the lines come from the
   same versions even if a price changes meanwhile. If any line's item has `is_available = false` (switched off after
   the API's check), raises `ITEM_UNAVAILABLE` with detail `{ menuItemId, name, available: 0 }` (the first in cart
   order). If any line's `unit_price_paise` is missing or differs from that read's `price_paise`, raises
   `PRICE_CHANGED` with detail `{ menuItemId, name, price }` (the first such line in cart order; `price` is the current price in rupees), which rolls back the stock reserved in step 1. Otherwise inserts the
   `orders` row: `total_paise = sum(price_paise * quantity)`, `status = 'PENDING_PAYMENT'`,
   `payment_status = 'PENDING'`, `estimated_ready_at = now() + stores.prep_time_max_minutes` minutes (a placeholder: `confirm_payment` sets the promise when the money lands),
   `idempotency_key = p_idempotency_key`, and the snapshot `store_name = stores.name`.
4. Inserts one `order_items` row per line with `line_number` = the line's position in `p_lines` (1-based),
   `unit_price_paise = price_paise`, `line_total_paise = unit_price_paise * quantity`, and the snapshots `name`,
   `image_url` and `category`, all from that read. `reserved_quantity` is
   `quantity` for a line whose decrement in step 1 succeeded and `0` for an untracked item. It is decided in the
   step 1 loop, where tracked rows are locked, so an item that becomes tracked in between is not counted.
5. Calls `emit_event('order.checkout_started', …)`. An idempotent replay returns at step 0 and emits nothing.

The conditional decrement means two customers can never both get the last unit. The loser's `update` waits for the
winner's row lock, then re-checks and finds too little stock.

| Raises               | Detail                            |
| -------------------- | --------------------------------- |
| `INSUFFICIENT_STOCK` | `{ menuItemId, name, available }` |
| `PRICE_CHANGED`      | `{ menuItemId, name, price }`     |
| `ITEM_UNAVAILABLE`   | `{ menuItemId, name, available }` |
| `STORE_CLOSED`       | `{ storeId }`                     |
| `STORE_PAUSED`       | `{ storeId, pausedUntil }`        |
| `NOT_FOUND`          | none                              |

When several apply, the first in this order wins: `NOT_FOUND`, `STORE_PAUSED`, `STORE_CLOSED`, `ITEM_UNAVAILABLE`, `INSUFFICIENT_STOCK`,
`PRICE_CHANGED` (the order of the steps above; within the step 2 loop, lines are checked in `menu_item_id` order, so
an earlier line short of stock is reported before a later line switched off).

### create_checkout

```sql
create_checkout(
  p_user_id uuid, p_store_id uuid, p_customer_name text,
  p_lines jsonb,                -- [{ menu_item_id, name, quantity, unit_price_paise, modifier_option_ids? }] in cart order
  p_hold_seconds integer,       -- must be positive (a plain exception otherwise: a caller bug, a 500)
  p_policy_version integer,     -- the policy version the customer consented to; null skips the check
  p_policy_snapshot jsonb,      -- the policy as shown; its 'version' must equal p_policy_version
  p_customer_phone text default null, p_note text default null, p_idempotency_key uuid default null,
  p_actor jsonb default null, p_request_id text default null, p_modifiers_enabled boolean default false,
  p_window_run_id uuid default null,       -- the pre-order run the cart is for
  p_preorders_on boolean default false,    -- the order_windows flag
  p_now timestamptz default now()          -- for tests; the API never sends it
) returns uuid                  -- the new order's id, or the one this key already created
```

The body described under [place_order](#place_order) (steps 0–5: the open and pause checks, pricing, modifiers and the
idempotency lock), with these changes from what that text describes:

- the order is `PENDING_PAYMENT` with `payment_status = 'PENDING'` and `hold_expires_at = clock_timestamp() + p_hold_seconds` (from when the order is written, so a wait for stock does not shorten the hold);
- after the store lock it reads the store's active `cancellation_policies` row (a store with none is version 0). When
  `p_policy_version` is not null and differs, it raises `POLICY_CHANGED`. Otherwise it stores `cancellation_policy_id`
  and `policy_snapshot` on the order (both null when `p_policy_version` is null). The store's share lock also waits for
  `set_cancellation_policy`, so the version read is the one in force when the order commits;
- each tracked item row is locked (`for no key update`) before its stock is decremented, in `menu_item_id` order, so a
  checkout waits for a transaction giving that item's stock back (an abandon, an expired hold, a cancel) and counts
  what it returned. The conditional update alone judges the row as it was before that commit and would refuse the unit
  coming back. Untracked items are not locked;
- it emits `order.checkout_started` ([JOBS.md](JOBS.md#order-events)), not `order.placed`, with `windowRunId` for a
  pre-order. A replay emits nothing;
- each line may carry a `note`, stored on `order_items.note`. A note, on the order or a line, raises `NOTE_NOT_ALLOWED`
  unless the store's `allow_order_notes` and, for a pre-order, the window's `allow_notes` are true;
- with `p_window_run_id` (P7-B.5) the run is locked (after the store) and must be this store's, not skipped, of a live
  window and open at `p_now` (`ORDER_WINDOW_CLOSED`); every line must be one of the window's items
  (`ORDER_WINDOW_MIXED`). `max_orders` and each item's `max_qty` are counted over the run's orders that are not
  `ABANDONED`, `CANCELLED` or `REJECTED` (`ORDER_WINDOW_FULL`). When the window bars options, a line naming any raises
  `MODIFIERS_NOT_ALLOWED` and the item's fixed choices are priced and stored (none while `p_modifiers_enabled` is false).
  The order takes `window_run_id`, `pickup_from` and `pickup_until`, `estimated_ready_at` is `pickup_from`, and the
  store's open and pause checks are skipped (a store that is not `ACTIVE` is still `NOT_FOUND`);
- without a run and with `p_preorders_on`, a line whose item is in a live window raises `ORDER_WINDOW_CLOSED`;
- `p_policy_snapshot` is stored whenever given, even with no version (a pre-order's is the pre-order rule,
  [PAYMENTS.md](PAYMENTS.md#pre-orders)).

| Raises                                      | Detail                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------- |
| `POLICY_CHANGED`                            | `{ storeId, version }` (the active version)                               |
| `ORDER_WINDOW_CLOSED`                       | `{ runId }`, or `{ menuItemId, name }` without a run                      |
| `ORDER_WINDOW_MIXED`                        | `{ menuItemId, name }`                                                    |
| `ORDER_WINDOW_FULL`                         | `{ runId }`, with `menuItemId`, `name`, `available` when one item is full |
| `MODIFIERS_NOT_ALLOWED`, `NOTE_NOT_ALLOWED` | `{ menuItemId, name }`                                                    |

It also raises everything the steps above raise. `POLICY_CHANGED` is checked after `STORE_CLOSED` and before the stock
loop; `POST /api/checkout` surfaces it ([API.md](API.md#database-errors-p0001)).

### abandon_checkout

```sql
abandon_checkout(
  p_order_id uuid,
  p_reason text,                -- HOLD_EXPIRED, CUSTOMER_CANCELLED or PAYMENT_FAILED (else a plain exception)
  p_actor jsonb default null, p_request_id text default null,
  p_release_key boolean default false
) returns boolean
```

Under the order's row lock (which serialises it against a second abandon and, from PR 08, a payment confirming the
order): a `PENDING_PAYMENT` order becomes `ABANDONED` and returns `true`. An order already `ABANDONED` returns `false`
and changes and emits nothing. Any other status raises `INVALID_STATUS_TRANSITION` with detail
`{ orderNumber, status }`; a missing order raises `NOT_FOUND`.

- Stock goes back as a cancel gives it back: every item it reserved is locked in id order, tracked now or not (the order `create_checkout` takes
  them in), only what the order took (`order_items.reserved_quantity`) is added, an item untracked since is left alone,
  and it is added in full, even past `stockMax` (the cap checks what a person types in `adjust_stock`, not stock
  returning). Each line's `reserved_quantity` then becomes 0, so nothing is returned twice.
- With `p_release_key`, the order's `idempotency_key` is set to null, so the customer's retry with the same key starts a
  new checkout, unless a payment is attached to the order: then it changes nothing and returns `false` (another request
  with the same key attached one meanwhile; the order stays payable through its session). The check comes after the
  status checks and before any stock moves.
- Emits `order.abandoned` with `{ orderNumber, from, to, reason }`.

### expire_holds, run_order_deadlines and purge_cron_history

- `expire_holds(p_now timestamptz default now(), p_limit integer default 200) returns integer`: selects up to `p_limit`
  `PENDING_PAYMENT` orders whose `hold_expires_at <= p_now`, oldest first, `for update skip locked` (a hold another
  transaction has locked is taken by the next run), locks every item the batch holds in id order (its abandons' locks
  last until the sweep commits, so locking per order would deadlock against a checkout or a cancel), and calls
  `abandon_checkout(id, 'HOLD_EXPIRED', actor { type: 'SCHEDULER' })` for each. Returns how many it abandoned. `p_now`
  lets tests inject the clock.
- `run_order_deadlines()`: what pg_cron runs every minute; today it calls `expire_holds(now())`. Acceptance has a job of
  its own ([below](#accept_order-reject_order-and-expire_acceptance)); the SLA and pickup windows have jobs of their own too ([Order deadlines](#order-deadlines)). `EXECUTE` is granted to nobody: only the cron job (the migration's
  role) runs it.
- `purge_cron_history(p_now, p_keep interval default '2 days') returns integer`: deletes `cron.job_run_details` rows
  that ended before `p_now - p_keep` and returns the count. A run every minute writes 1440 rows a day that pg_cron never
  trims. Nobody has `EXECUTE`.

Schedules: [JOBS.md](JOBS.md#schedules).

### business_date and next_pickup_token

`business_date(p_at timestamptz, p_timezone text) returns date` is `((p_at at time zone p_timezone) - interval '4 hours')::date`:
the business day starts at 04:00 store-local (a platform constant), so an order at 00:30 after a late shift counts with the
evening before. `next_pickup_token(p_store_id uuid, p_business_date date) returns text` upserts the day's `store_token_counters` row
(`last_value + 1`, which serialises placements at one store until the order row is written) and returns a random number
the store has not used that business day: three digits (`482`) for the day's first 900 orders, then four, then five. The
count only picks the range; uniqueness is checked against `orders`, so the function is distinct only when called from
`create_checkout`, which inserts the order in the same transaction. P0001 messages: none.

### collect_order

```sql
collect_order(
  p_order_id uuid,
  p_method text,                    -- 'QR' | 'CODE' | 'MANUAL'
  p_code_ok boolean,                -- the API's verdict on the typed or scanned code
  p_from_statuses order_status[],   -- as update_order_status
  p_actor jsonb default null,
  p_request_id text default null
) returns text                      -- COLLECTED | REPEATED | WRONG_CODE | LOCKED
```

The 6-digit code is compared in the API, which holds the secret; this function counts and decides under the order's lock
(`for update`), so parallel guesses cannot pass the limit together. It raises `VALIDATION_ERROR` for another method and `NOT_FOUND`
for no order. A collected order answers `REPEATED` and changes nothing. For `QR` and `CODE` on an order whose status is in
`p_from_statuses`: five or more failed attempts answer `LOCKED`; a wrong code adds one to `pickup_failed_attempts` and answers
`WRONG_CODE`. `MANUAL` skips both. Otherwise it calls [`update_order_status`](#update_order_status) to `COLLECTED` (so it
inherits that function's `INVALID_STATUS_TRANSITION` for an order in another status, its audit row and its `order.collected` event), then sets
`pickup_method` and `pickup_verified_at`, calls [`post_order_settled`](#order-deadlines) in the same transaction and answers
`COLLECTED`. From `EXPIRED` (a late collection, `p_from_statuses` includes it) the order was settled at expiry, so no money moves again. The API maps `WRONG_CODE` to 400 `PICKUP_CODE_INVALID` and
`LOCKED` to 423 `PICKUP_LOCKED`.

| Raises             | Detail |
| ------------------ | ------ |
| `VALIDATION_ERROR` | none   |
| `NOT_FOUND`        | none   |

### update_order_status

```sql
update_order_status(
  p_order_id uuid,
  p_next_status order_status,
  p_from_statuses order_status[],  -- statuses allowed to move to p_next_status (from ALLOWED_TRANSITIONS, read from ORDER_MACHINE)
  p_actor jsonb default null,      -- { type, id, role }
  p_request_id text default null   -- the request's x-request-id
) returns boolean                  -- true: the status changed; false: a repeat, nothing changed
```

It sets `app.actor` and `app.request_id` for the transaction (as `create_checkout` does), then:

1. Selects the order `for update` (a second request for it waits, then sees the first one's status). No order: raises
   `NOT_FOUND`.
2. When the order already has `p_next_status` and `p_from_statuses` is not empty (some transition leads there; never
   `PLACED`): returns `false`. No update, no stock change, no event.
3. When its status is not in `p_from_statuses`: raises `INVALID_STATUS_TRANSITION` with detail
   `{ orderNumber, status }` (the current status). A pre-order still `PLACED` moving anywhere but `CANCELLED` or
   `REJECTED` before its run's `cutoff_at` raises `PREORDER_BEFORE_CUTOFF` with `{ orderNumber }`: its batch starts it
   (`20261225080100_order_window_batch.sql`, P7-B.5).
4. Updates the status. When `p_next_status = 'CANCELLED'`: locks the tracked items it will restock `order by id for no key update`
   (the order `create_checkout` takes them in, and the restock's own mode, which a placement's foreign-key check does not wait
   on, so a cancel and a placement of the same items cannot deadlock), then adds back the summed `order_items.reserved_quantity` per
   menu item to `menu_items.stock_quantity`, only where `stock_quantity is not null`. An item that had no stock count
   when ordered reserved `0`, so tracking it later never creates stock on a cancel. A second cancel is a repeat
   (step 2), so stock is restored at most once. When `p_next_status = 'READY'`: sets `ready_at = now()` and
   `pickup_deadline = now()` plus the store's `pickup_window_minutes` (`20261221160000_order_deadlines.sql`).
5. Calls `emit_event('order.<status lower>', 'order', id, store_id, { orderNumber, from, to }, p_actor,
p_request_id)` and returns `true`.

The transition rules live in the API, not here. The function only enforces "the status is still one of these".

| Raises                      | Detail                    |
| --------------------------- | ------------------------- |
| `NOT_FOUND`                 | none                      |
| `INVALID_STATUS_TRANSITION` | `{ orderNumber, status }` |

### accept_store_invite

`accept_store_invite(p_token_hash, p_user_id, p_email, p_actor, p_request_id, p_now)` (security invoker, `EXECUTE` for
`service_role` only; `20261112093000_accept_store_invite.sql`) accepts an invite in one transaction and returns the
`store_memberships` row. It locks the invite by `token_hash`, inserts the membership (`created_by` is the inviter) and
sets `accepted_at` and `accepted_by`, then emits `store.member_joined` (`store_invite`, ids and the role only) with the
actor and request id. A repeat by the account that accepted it returns the membership and changes nothing. An existing
member with the same role consumes the invite; one with another role is refused, since an invite never changes a role.

| Message     | When                                                                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_FOUND` | every refusal, with no detail: unknown token, another account's email, expired, revoked, accepted by someone else, a member of another role (it stays open) |

### accept_brand_invite

`accept_brand_invite(p_token_hash, p_user_id, p_email, p_actor, p_request_id, p_now) returns brands` (plpgsql, invoker,
`service_role` only; `20261122090158_accept_brand_invite.sql`) locks the brand row and then the invite (the order
`create_brand_invite` takes, so an accept and a re-issue never deadlock), sets
`brands.owner_id` (`brands_audit` records `brand.changed` with the accepter as actor), marks the invite accepted
(`accepted_at`, `accepted_by`) and emits `brand.owner_joined` (`brand_invite`, no store, `{ brandId }`). A repeat by the
account that accepted it returns the brand and changes nothing.

| Message     | When                                                                                                                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_FOUND` | every refusal, with no detail: unknown token, another account's email, expired, revoked, accepted by someone else, a brand that has an owner by now (D4), a platform `ADMIN` account (D6) |

### attach_payment

```sql
attach_payment(
  p_order_id uuid, p_provider text, p_gateway_order_id text, p_amount_paise bigint,
  p_actor jsonb default null, p_request_id text default null
) returns uuid  -- the payment's id
```

`security definer` (the API's role may only read `payments`), `EXECUTE` for `service_role` only. Under the order's row
lock, so it and `abandon_checkout` never interleave: a checkout let go cannot get a payment, and an order with a
payment is never let go to make way for a retry. Inserts the `payments` row (`CREATED`) and emits `payment.created`
with `{ orderId, provider }` ([JOBS.md](JOBS.md#order-events)). Idempotent: the same provider and provider order again
returns the payment already attached. Raises:

| Message            | Detail                     | When                                                                                                                                                                                    |
| ------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_FOUND`        | none                       | no such order                                                                                                                                                                           |
| `CHECKOUT_EXPIRED` | `{ orderId, orderNumber }` | the order is not `PENDING_PAYMENT` (the hold ran out, or the checkout was let go), or its `hold_expires_at` has passed though the sweep has not abandoned it yet, and it has no payment |
| plain exception    |                            | the order has another payment already, or `p_amount_paise` is not the order's `total_paise`                                                                                             |

### confirm_payment

```sql
confirm_payment(
  p_order_id uuid, p_provider text, p_gateway_order_id text,
  p_amount_paise bigint,         -- what the provider says was paid
  p_method text,                 -- 'upi', 'card', ... (at most 40 characters)
  p_paid_at timestamptz,
  p_acceptance_enabled boolean,  -- the API sends the acceptance_flow flag for the store (P5.5)
  p_promised_minutes integer default null, -- the cart's ETA (domain/eta.ts); 1–600, else prep_time_max_minutes
  p_actor jsonb default null, p_request_id text default null
) returns order_status           -- the order's status afterwards
```

`20261220100200_confirm_payment.sql` (P5 PR 08, [PAYMENTS.md](PAYMENTS.md#confirming-a-payment)), `security definer`,
`service_role` only. The one function that turns a paid checkout into an order the kitchen sees. The return from the
payment page, the webhook and the reconciler all reach it through `confirmPaidOrder`, so a duplicate or late signal
changes nothing. It sets `app.actor` and `app.request_id`, locks the order and its payment (matched on order, provider and
gateway order id), then:

1. A payment already `PAID`, `PARTIALLY_REFUNDED` or `REFUNDED` returns the order's status and emits nothing.
2. An `p_amount_paise` that is not the order's `total_paise` raises `PAYMENT_AMOUNT_MISMATCH` and changes nothing.
   An order that is neither `PENDING_PAYMENT` nor `ABANDONED` raises `INVALID_STATUS_TRANSITION`.
3. An `ABANDONED` order (paid after its hold was let go) takes its stock again, all lines or none (items locked in id
   order, a conditional decrement, in a savepoint; an untracked item needs nothing). When a line cannot be taken the
   payment is still recorded `PAID`, the order becomes `REJECTED` with `payment_status = 'PAID'`, the whole total is
   refunded through `request_refund` (`LATE_PAYMENT`), `order.rejected` is emitted
   (reason `STOCK_UNAVAILABLE_AFTER_PAYMENT`) and the order gets no pickup token.
4. Otherwise the payment is `PAID` (`paid_at`, `method`) and the ledger posts `PAYMENT_CONFIRMED`
   (`GATEWAY_CLEARING` → `CUSTOMER_FUNDS`, key `PAYMENT_CONFIRMED:<payment id>`); `payment.confirmed` is emitted. The
   order takes `commission_bps` (the store's, else `site_settings.default_commission_bps`), `paid_at`,
   `promised_ready_at` = now plus `p_promised_minutes` (or `prep_time_max_minutes`), `estimated_ready_at` = the same,
   `sla_deadline` = the promise plus `sla_buffer_minutes`, `hold_expires_at = null`, `payment_status = 'PAID'`.
5. The status is `AWAITING_ACCEPTANCE` when `p_acceptance_enabled` and the store's `acceptance_mode` asks for it
   (`ALL`, or `LIMITED_ITEMS` with a stock-tracked line; `acceptance_deadline` is then set, [accept_order](#accept_order-reject_order-and-expire_acceptance) moves it on), else `PLACED`. The pickup
   token is given last (`give_pickup_token`), then `order.placed` or `order.awaiting_acceptance` is emitted with
   `{ orderNumber, pickupToken }`.

**A pre-order** (`window_run_id` set, P7-B.5). The run is locked (`for update`) before the order, as `cancel_order`
does. A `PENDING_PAYMENT` one paid after its run was skipped is `REJECTED` and refunded in full (`LATE_PAYMENT`, reason
`ORDER_WINDOW_CLOSED_AFTER_PAYMENT`) and its stock returned. Otherwise it is `PLACED`, never `AWAITING_ACCEPTANCE`; `promised_ready_at` and
`estimated_ready_at` are `pickup_from`, `sla_deadline` is `pickup_until`, and `business_date` and `pickup_token` are the
pickup day's. Paid after it was `ABANDONED`, it is `REJECTED` and refunded in full (`LATE_PAYMENT`, event reason
`ORDER_WINDOW_CLOSED_AFTER_PAYMENT`) when the run has since been skipped, its window deleted, its cutoff passed (on `clock_timestamp()`), its
`max_orders` filled, or one of its items no longer fits that item's `max_qty`. Placed after its run's reminder sweep
(and before `pickup_until`), it also emits `order.pickup_soon`.

| Message                     | Detail                               | When                                                                        |
| --------------------------- | ------------------------------------ | --------------------------------------------------------------------------- |
| `NOT_FOUND`                 | none                                 | no such order, or no payment matching the provider and gateway order id     |
| `PAYMENT_AMOUNT_MISMATCH`   | `{ orderId, paidPaise, totalPaise }` | step 2; the service raises an `InvariantError` (a 500) for a person to read |
| `INVALID_STATUS_TRANSITION` | `{ orderNumber, status }`            | the order is already past checkout but its payment was not paid             |

`mark_payment_failed(p_order_id, p_gateway_order_id, p_actor, p_request_id)` (same migration, `service_role` only):
the provider says the payment failed. Sets the payment `FAILED` and emits `payment.failed`; the order stays
`PENDING_PAYMENT`, so the customer may try again while the hold lasts. Returns true when it changed now; a payment that
is not `CREATED` or `PENDING` (paid already: a late or out-of-order signal; failed already) returns false. Raises
`NOT_FOUND` for a payment that is not the order's. `give_pickup_token(order, store)` (nobody may execute it) is the pickup token
step `place_order` used to carry: it takes the day's token from `next_pickup_token` and writes `business_date` and
`pickup_token`.

### Refund functions

`20261220100100_refunds.sql` (P5 PR 07 and 11, [PAYMENTS.md](PAYMENTS.md#refunds)); all `security definer`,
`service_role` only.

- `request_refund(p_order_id, p_amount_paise, p_reason, p_actor, p_request_id) returns uuid`: locks the order's payment
  (two requests for one order serialise there), inserts the refund `REQUESTED`, posts `REFUND_REQUESTED`
  (`CUSTOMER_FUNDS` → `REFUNDS_PAYABLE`, key `REFUND_REQUESTED:<refund id>`) and emits `refund.requested` (ids and the
  reason, never an amount). The transition functions call it inside their own transaction; no route does. A non-positive
  amount or a missing reason is a plain exception. P0001: `PAYMENT_NOT_PAID` (`{ orderId, state }`: no payment, or
  not `PAID` or `PARTIALLY_REFUNDED`) and `REFUND_EXCEEDS_PAYMENT` (`{ orderId, refundablePaise }`: more than the
  payment less every refund already asked for, processed or not).
- `begin_refund_attempt(p_refund_id) returns refund_state`: the worker starts an attempt, `REQUESTED` → `PROCESSING`,
  `attempts + 1`. It answers `PROCESSING` (go ahead; a second attempt of one the worker lost counts too), or
  `PROCESSED` / `MANUAL_REVIEW` (nothing to do). `NOT_FOUND` for an unknown refund.
- `mark_refund_processed(p_refund_id, p_gateway_refund_id, p_actor default {"type": "SYSTEM"}, p_request_id default
null) returns boolean` (the actor and request id since `20261222091100_reconciliation.sql`; the reconciler passes
  `RECONCILER`): the provider has paid. Locks the payment
  then the refund, sets `PROCESSED`, `processed_at` and `gateway_refund_id`, adds to `payments.refunded_paise` (state
  `REFUNDED` once all of it is back, else `PARTIALLY_REFUNDED`), posts `REFUND_PROCESSED` (`REFUNDS_PAYABLE` →
  `GATEWAY_CLEARING`) and emits `refund.processed` (subscribed to `q_notifications`: the customer's "₹X refunded"
  push). True when it changed now; a repeat changes nothing. A refund given up as `MANUAL_REVIEW` that the provider paid
  after all is marked processed too. `NOT_FOUND` for an unknown refund.
- `mark_refund_retry(p_refund_id, p_error, p_give_up default false) returns refund_state`: an attempt failed. Back to
  `REQUESTED` with `last_error` (cut to 500 characters); with `p_give_up` (the last attempt) `MANUAL_REVIEW` and a
  `refund.manual_review` event. The money stays in `REFUNDS_PAYABLE` either way. A refund already `PROCESSED` or in
  `MANUAL_REVIEW` is left as it is.

### cancel_order

The one way an order is cancelled through the API, `security definer`, `service_role` only. Two overloads:

- `cancel_order(p_order_id uuid, p_expected_status order_status, p_by text, p_refund_percent integer, p_reason text default null,
p_note text default null, p_actor jsonb default null, p_request_id text default null) returns boolean`
  (`20261221051000_cancel_order_v2.sql`, P5 PR 16–17), the one `order.service` calls. The rules, all under the order's
  lock:
  - `p_by` is `CUSTOMER` or `STORE`; `p_refund_percent` is 0 to 100; a store's `p_reason` is `OUT_OF_STOCK`, `TOO_BUSY`,
    `CLOSING` or `OTHER` (anything else is a plain exception).
  - `p_expected_status` null means no expectation (the store's). Otherwise a status that moved since is refused with
    `INVALID_STATUS_TRANSITION`, so a customer is never refunded by the terms of a stage the order has left.
  - The customer cancels from `AWAITING_ACCEPTANCE`, `PLACED` or `PREPARING`; the store from `PLACED` or `PREPARING`;
    any other status is `INVALID_STATUS_TRANSITION`.
  - The percentage is forced to 100 for a store's cancel, for any cancel from `AWAITING_ACCEPTANCE`, and for any cancel of an
    order with `sla_breached_at` set (`20261221160000_order_deadlines.sql`; the refund's reason is then `SLA_BREACH`).
  - Stock goes back only from `AWAITING_ACCEPTANCE` or `PLACED`, through `return_order_stock` (which also zeroes
    `order_items.reserved_quantity`). A cancelled `PREPARING` order keeps its reservation: the food was used.
  - A pre-order (`20261225100000_preorder_cancel.sql`): its run is locked `for share` before the order. A customer's
    cancel from `greatest(cutoff_at, cancel_until)` on (`clock_timestamp()`, not the transaction's time) raises
    `NOT_CANCELLABLE` (detail `{ orderNumber, status }`), unless `sla_breached_at` is set. Its percentage is forced to
    100 ([PAYMENTS.md](PAYMENTS.md#pre-orders)).
  - It sets `orders.status_reason` (the store's reason, or `CUSTOMER_CANCELLED`) and `status_note` (the store's note,
    trimmed, null when empty).
  - With a `PAID` or `PARTIALLY_REFUNDED` payment, the refund is `least(left of the payment, round(total × percent / 100))`
    through `request_refund` (reason `STORE_CANCELLED` or `CUSTOMER_CANCELLED`). The rest of the payment is the fee,
    posted as `CANCELLATION_FEE` (idempotency key `CANCELLATION_FEE:<order>`): debit `CUSTOMER_FUNDS`, credit the store's
    `VENDOR_PAYABLE` (the fee less the commission) and `PLATFORM_REVENUE` (`round(fee × commission_bps / 10000)`, half
    up) ([PAYMENTS.md](PAYMENTS.md#cancelling)). While `site_settings.max_cancellation_fee_percent` is 0 no policy
    leaves a fee, so this posting stays dormant. An order with no such payment (placed before P5) moves status and stock only.
  - It emits `order.cancelled` with `{ orderNumber, from, to, by, reason }`. True when it cancelled now; a repeat
    (already `CANCELLED`) is false and changes, refunds and emits nothing.
  - P0001 messages: `NOT_FOUND`, `INVALID_STATUS_TRANSITION` (detail `{ orderNumber, status }`), and the errors of
    `request_refund` and `post_journal`. Bad `p_by`, percentage or reason are plain exceptions.
- `cancel_order(p_order_id uuid, p_from_statuses order_status[], p_reason refund_reason, p_actor jsonb default null,
p_request_id text default null)` (`20261220100500_cancel_refunds.sql`), the 5-argument one: kept for the API deployed
  before the 8-argument one, refunds all that is left (fees were 0) and moves the order through
  [`update_order_status`](#update_order_status). A later migration drops it.

### accept_order, reject_order and expire_acceptance

`20261220164500_acceptance.sql` (P5 PR 14; [PAYMENTS.md](PAYMENTS.md#acceptance) explains the flow). All three raise
`NOT_FOUND` for a missing order and `INVALID_STATUS_TRANSITION` with `{ orderNumber, status }` when the order is not
`AWAITING_ACCEPTANCE` (and is not the repeat described below). Each locks the order row first.

- `accept_order(p_order_id uuid, p_actor jsonb default null, p_request_id text default null) returns boolean`
  (`service_role` only): `AWAITING_ACCEPTANCE` to `PLACED`, emitting `order.accepted` (not `order.placed`: the store's
  "new order" notification already went out on `order.awaiting_acceptance`) with `{ orderNumber, from, to }`. True when
  it moved now; an order already `PLACED` returns false and emits nothing. An accept that loses the race to the deadline
  finds `REJECTED` and is refused. It records `orders.accepted_at`.
- `reject_order(p_order_id uuid, p_reason text, p_note text default null, p_actor jsonb default null, p_request_id text
default null) returns boolean` (`security definer`, `service_role` only; refunds are `select` only for
  `service_role`). `p_reason` is `OUT_OF_STOCK`, `TOO_BUSY`, `CLOSING`, `OTHER` or `ACCEPTANCE_TIMEOUT`, else a plain
  exception. `AWAITING_ACCEPTANCE` to `REJECTED` with `status_reason` and `status_note` (trimmed, null when empty), the
  stock back (`return_order_stock`), and `request_refund` for what is left of the payment (`ACCEPTANCE_TIMEOUT` for the
  timeout, else `REJECTED_BY_STORE`), all in one transaction; emits `order.rejected` with `{ orderNumber, from, to,
reason }`. True when it moved now; an order already `REJECTED` returns false, and changes and emits nothing.
- `expire_acceptance(p_now timestamptz default now(), p_limit integer default 200) returns integer` (`service_role`
  only): selects up to `p_limit` `AWAITING_ACCEPTANCE` orders whose `acceptance_deadline <= p_now`, oldest first, `for
update skip locked` (an order the store is accepting right now is skipped: the accept wins, or the next run takes
  it), locks every item the batch returns in id order, and calls `reject_order(id, 'ACCEPTANCE_TIMEOUT', null, actor {
type: 'SCHEDULER' })` for each. Returns how many it rejected.
- `return_order_stock(p_order_id uuid) returns void`: nobody may execute it. Puts back what the order reserved
  (`order_items.reserved_quantity`), items locked in id order, an item that is no longer tracked left alone, and zeroes
  the reservation so a second call returns nothing.

**Decision.** Context: the plan put the deadline sweep inside `run_order_deadlines()`. Decision: a pg_cron job of its
own, `acceptance-deadlines`, every minute. Consequence: a failure here cannot roll back the minute's expired holds, and
two batches of item locks (each in id order, one after the other) are never in one transaction, where they could
deadlock with a cancel or a checkout. `escalate-complaints` set the precedent.

### delete_own_account

`delete_own_account(p_user_id uuid, p_actor jsonb default null, p_request_id text default null) returns boolean`
(`20261221050350_account_deletion.sql`, `security definer`, `service_role` only; ROADMAP P9.4). Locks the profile
`for update` (a checkout's order insert waits on its key-share lock), then refuses with P0001 `ACCOUNT_IN_USE`,
`detail.reason` one of `ADMIN`, `BRAND_OWNER`, `LIVE_ORDER` (`PENDING_PAYMENT` to `READY`), `MONEY_PENDING` (a payment
`CREATED` or `PENDING`, or a refund not `PROCESSED`) or `OPEN_COMPLAINT` (`OPEN` or `ESCALATED`). Otherwise, in one
transaction: the caller's orders lose `customer_name` (to "Deleted customer"), `customer_phone` and `note`, and keep
everything else; their `store_memberships` are deleted (each audited as `membership.changed` under `p_actor`); their
`push_subscriptions`, `notifications` and `session_activity` are deleted; the profile is anonymised and gets
`deleted_at`; and `account.deleted` is emitted (`profile`, no store, `{ ordersAnonymised, storesLeft }`). True when it
deleted now; false for a profile already deleted (nothing changes). P0001 `NOT_FOUND` for no profile. The same
migration creates `q_accounts` (subscribed to `account.deleted`) and the `orders_refuse_deleted_account` trigger: before
an order insert it takes `for key share` on the profile, so a checkout already past `requireAuth` waits for the
deletion and is then refused (P0001 `UNAUTHORIZED`). Complaints, closed ones included, stay with the order records.

### record_payment_event and purge_payment_events

`20261220100300_payment_events.sql` (P5 PR 10). `record_payment_event(p_provider, p_provider_event_id, p_kind,
p_gateway_order_id, p_payload) returns boolean` (definer, `service_role` only) inserts into `payment_events` with
`on conflict (provider, provider_event_id) do nothing` and, for a new row, emits `payment.webhook_received`
(`{ provider, kind }`, `SYSTEM` actor) in the same transaction. True when kept now; false for a provider's retry, which
queues nothing. `purge_payment_events(p_now default now(), p_keep default '30 days') returns integer` (invoker,
`service_role` only) deletes older rows; pg_cron runs it as `purge-payment-events` daily at `32 21 * * *` UTC (03:02
IST). P0001 messages: none.

### WhatsApp functions (P7-B.3a)

- `record_whatsapp_event(p_message_id, p_phone_number_id, p_wa_id, p_sender_phone, p_type, p_body, p_request_id, p_sender_name, p_sent_at)`
  (`p_sent_at` Meta's time for the message, stored as `sent_at` no later than now) returns `NEW`, `REPEAT` (that `message_id` is already stored; nothing changes) or `UNKNOWN_NUMBER` (no store
  holds `p_phone_number_id`; the row is still kept, with `store_id` null, so the sender and the text of a message to an
  unknown number are retained until `purge_whatsapp_events()` deletes them after 14 days; no event is emitted). On
  `NEW` it inserts the row and emits `whatsapp.received`
  (aggregate `whatsapp_event`, the store, payload `{}`, actor `{ type: 'WEBHOOK' }`), so the worker reads the
  message from the row and the queue carries no personal data.
- `link_whatsapp(p_code_hash, p_wa_id, p_sender_phone, p_now default now(), p_request_id)` returns `LINKED`,
  `INVALID` (no such code, used or expired: one answer for all three) or `TAKEN` (another profile holds the chat
  under either of its keys, `p_wa_id` or `p_sender_phone`, or links it in a racing transaction: the
  `unique_violation` is caught). A used code whose profile already holds this chat answers `LINKED` again (a
  redelivered job); a deleted profile's code answers `INVALID`. An advisory lock on the sender serializes two links
  from one chat (under either key); the profile is locked `for update` before the code (the order
  `delete_own_account` takes them in), so a phone edit or a deletion in flight finishes first. Then it sets the profile's `whatsapp_id` and `whatsapp_opt_in_at` (never `phone_verified_at` since
  `20261223090200_whatsapp_link_proves_no_phone.sql`: a LINK shows only that the phone's owner sent some code), marks
  the code used and emits `whatsapp.linked` (aggregate the profile, payload `{}`). `app.actor` is the profile.
- `claim_whatsapp_send(p_notification_id, p_store_id, p_now)` returns `CLAIMED`, `SENT` (already sent: do
  nothing) or `CAPPED` (the UTC month's rows reached `whatsapp_monthly_template_cap`). An advisory transaction lock
  serializes the count, so two workers cannot both take the last place. The month counts
  `attempts`: a retry of an unsent row takes another place (Meta may have accepted the try whose answer was lost), or
  is `CAPPED`; a row claimed in an earlier UTC month moves to this month as its first attempt. A retryable failure (an
  unknown outcome) keeps its place, even once dead-lettered, until the claim moves to another month or is purged.
- `release_whatsapp_send(p_notification_id)`: a refusal Meta confirmed gives that try's place back: one attempt
  fewer, the unsent row deleted when none is left; a sent row is never touched. Under the same advisory lock.
- `hand_back_chats(p_now default now())` (P7-B PR 23) sets every `STAFF` chat whose handover and last staff reply are
  both more than 24 hours old back to `BOT`, and returns how many; pg_cron job `hand-back-chats` every 10 minutes.
- `purge_whatsapp_messages(p_now default now(), p_keep default '90 days')` deletes older inbox messages; nightly job
  `purge-whatsapp-messages`.
- `apply_chat_turn(p_event_id, p_chat_id, p_version, p_changes jsonb, p_inbox text[] default '{}', p_handoff jsonb default null)` (P7-B PR 23)
  commits one bot turn in one transaction: the chat's changed columns (only over `p_version`), the inbox messages, and
  the inbound message marked handled. Returns `APPLIED`, `DONE` (already handled: a redelivered job answers nothing),
  `STALE` (another write changed the chat) or `INBOX_OFF` (a handover to an inbox the café switched off). Locks the
  message, the store (shared) and the chat, in that order; a failure rolls all of it back for the job's retry. With
  `p_handoff` (`{ tokenHash, senderPhone, ttlSeconds }`, PR 26) and a non-empty cart it inserts a
  [`cart_handoffs`](#cart_handoffs) row holding the cart as locked, so a `STALE` turn leaves none. It leaves the chat's
  cart as it is (the claim empties it), and a new handoff or a turn that changes the cart sets `expires_at` to now on
  the chat's unread handoffs.
- `confirm_chat_reply(p_message_id, p_at default now())` records a sent staff reply: `pending` off and the chat's
  `last_staff_reply_at`, in one transaction. Idempotent.
- Trigger `stores_inbox_off` (`release_chats_on_inbox_off()`): `whatsapp_inbox_enabled` switched off hands the store's
  `STAFF` chats back to the bot in the same transaction.
- `claim_cart_handoff(p_token_hash, p_now default now())` (PR 26) marks an unread, unexpired handoff read and returns
  `(id, store_id, store_slug, store_name, items)` in one statement; unknown, used and expired give no row. In the same
  transaction it empties the chat's cart when it still holds the handoff's items. It locks the chat before the
  handoff, the order `apply_chat_turn` takes them in, and checks expiry against the clock after that lock.
- `link_whatsapp_from_order(p_user_id, p_order_id, p_now default now(), p_request_id)` (PR 26) returns `LINKED` (also
  when already linked and getting updates; linked but stopped by STOP, it turns updates back on), `NO_MATCH` (not the caller's order, no handoff or sender number, or the profile's phone is not
  verified or is another number) or `TAKEN` (another profile holds the chat). It locks the sender then the profile as
  `link_whatsapp` does, sets `whatsapp_id` and `whatsapp_opt_in_at`, never `phone_verified_at`, and emits
  `whatsapp.linked`.
- `purge_cart_handoffs(p_now default now(), p_keep default '1 day')` deletes handoffs expired longer than `p_keep` ago.
- `create_notification(..., p_request_id default null, p_whatsapp boolean default false)`: with `p_whatsapp`, a
  customer whose profile is linked and opted in, for an order whose store is `LIVE`, also gets one
  `{ type: 'whatsapp.send', payload: { notificationId } }` on `q_whatsapp`, in the same transaction as the row, so
  the notification's own `(event_id, user_id)` uniqueness keeps it to one message per order event. The API passes
  `p_whatsapp` only when the template has a WhatsApp form and `notifications_whatsapp` is on.

### submit_review and recount_rating

- `submit_review(p_order_id, p_user_id, p_rating, p_comment, p_tags, p_items, p_actor, p_request_id, p_now) returns table
(review_id, outcome)`. Sets `app.actor` and `app.request_id`. Locks the order, then takes a transaction advisory lock
  on the order's store (`rating:<store_id>`): every write of a café's ratings, its dishes' included, runs one after
  another, so each recount sees the others' rows. `p_items` is a jsonb list of `{ order_item_id, rating }` (5 or 1),
  each a line of this order, once. Inserts the review, or within 24 hours of `created_at` changes it and replaces its
  thumbs; then recounts the store and every dish it rates now or rated before. An edit sets the status from the comment
  again (`FLAGGED` on a blocked word, else `PUBLISHED`), except that a `HIDDEN` review stays `HIDDEN` and one with a
  pending café report (`FLAGGED`, `reported_at` set, no admin decision since) stays `FLAGGED` (`20261226130000_review_reads.sql`).
  Raises `NOT_FOUND` (not the caller's
  order), `REVIEW_NOT_ALLOWED` (not `COLLECTED`, one never paid for included, or collected `review_window_days` before `p_now`
  or longer, by `pickup_verified_at`; null counts as outside), `REVIEW_ITEM_INVALID` and `REVIEW_EXISTS` (past the 24
  hours). `outcome`: `submitted` (emits `review.submitted`), `edited` (emits `review.edited`) or `unchanged` (the same
  rating, comment, tags and thumbs: nothing written, no event). Two submits of one order sent together: the second
  edits what the first wrote. `p_now` is for the tests.
- `recount_rating(p_entity_type, p_entity_id) returns void`: counts one café's or dish's PUBLISHED ratings into
  `rating_aggregates`. Its callers hold the café's lock.
- `report_review(p_store_id, p_review_id, p_reason, p_actor, p_request_id) returns boolean` (P7 PR 03): sets `app.actor`
  and `app.request_id`, takes the café's `rating:<store_id>` lock, then locks the review of that café (another café's,
  or none, raises `NOT_FOUND`). A review that is not `PUBLISHED` returns false and writes nothing. Otherwise it becomes
  `FLAGGED` with `reported_reason`, `reported_at` and `reported_by` (the actor's user id), the café and every dish the
  review rates are recounted, and `review.reported` is emitted with `{ from, to }`, never the reason. Returns true.
- `moderate_review(p_review_id, p_status, p_reason, p_actor, p_request_id) returns boolean`: `p_status` must be
  `PUBLISHED` or `HIDDEN` (anything else raises: a caller's bug). Sets the actor, reads the review's café, takes its
  rating lock, then locks the review (`NOT_FOUND` when there is none). The same status returns false and writes nothing;
  otherwise it sets the status, `moderated_reason`, `moderated_at` and `moderated_by`, recounts as above and emits
  `review.moderated` (`{ from, to }`); `store_reviews_audit` records the status change under the actor. Returns true.

Both are `service_role` only and invoker, like `submit_review`.

### Cost functions

- `set_item_cost(p_store_id, p_menu_item_id, p_unit_cost_paise, p_effective_from, p_actor, p_request_id)` and
  `set_option_cost(…, p_option_id, …)` `returns boolean`: write that day's cost, emit `item_cost.set` /
  `option_cost.set` (payload `effectiveFrom`, no amount) and return true; the same cost again writes nothing. Raise
  `NOT_FOUND` (not this store's) and `COST_DATE_INVALID` (before 2020 or after today in the store's timezone).
- `add_expense(p_store_id, p_id, …)` and `delete_expense(p_store_id, p_expense_id, …)` `returns boolean`: emit
  `expense.added` / `expense.deleted` (no amount or note); a repeat returns false. `add_expense` raises `NOT_FOUND` at a
  brand template or for an id another store holds, and `COST_DATE_INVALID` as above.
- `item_cost_on(p_menu_item_id, p_date)` and `option_cost_on(p_option_id, p_date)`: the latest cost by that day, its
  own first, else its template's (`from_template`). `store_item_costs` and `store_option_costs` list them for a store's
  live items and options.
- `order_line_cost(p_order_item_id, p_date) returns bigint`: quantity × (the item's cost + its chosen options'); null
  when the item has no cost by then, and an option with none adds nothing. For the daily rollup's COGS.

### open_complaint, answer_complaint and escalate_complaints

Each sets `app.actor` and `app.request_id` and emits one event, with ids and the decision only. `p_now` is for the tests.

- `open_complaint(p_user_id, p_to_store, p_kind, p_body, p_order_id, p_max_open, p_actor, p_request_id, p_now) returns uuid`. Raises
  `NOT_FOUND` (not the caller's order, or one never placed), `COMPLAINT_WINDOW_CLOSED` (to the store: not `COLLECTED`, or
  collected `complaint_window_hours` before `p_now` or longer, by `pickup_verified_at`) and `COMPLAINT_EXISTS` (a unique index
  above, so two taps at once open one), and `COMPLAINT_LIMIT` (straight
  to an admin: the customer already has `p_max_open` unresolved ones there, counted under a lock on the user). Emits
  `complaint.opened`.
- `answer_complaint(p_complaint_id, p_decision, p_store_id, p_note, p_actor, p_request_id, p_now) returns boolean`. With
  `p_store_id`, that store answers its own `OPEN` complaint, within 48 hours of it even when the sweep is late; without it, an admin answers an `ESCALATED` one. Locks the row.
  False when it already has that answer from the same side. Raises `NOT_FOUND` and `INVALID_STATUS_TRANSITION`. Emits `complaint.decided` (a
  store), `complaint.resolved` (an admin) or `complaint.escalated` (`REFUND_ASKED`).
- `attach_complaint_photo(p_complaint_id, p_user_id, p_upload_id, p_actor, p_request_id) returns boolean`. Puts the customer's own
  `UPLOADED` or `PROCESSED` private upload, started for this complaint, on it while it is unanswered. False when it is already its
  photo. Raises `NOT_FOUND` (not their complaint or upload), `INVALID_STATUS_TRANSITION` (resolved), `PHOTO_EXISTS` (it has one that
  did not fail) and `UPLOAD_INVALID` (not in storage yet, refused, or started over 23 hours ago: the sweep may be taking it). Emits `complaint.photo_added`, which notifies nobody.
- `escalate_complaints(p_now, p_limit default 200) returns integer`, as `SCHEDULER`: an `OPEN` one 48 hours old becomes
  `ESCALATED` (`complaint.escalated`), and an unresolved one 25 days old gets `overdue_at` (`complaint.overdue`), once.

### Order window functions

`20261218142543_order_windows.sql` (P7-B PR 09). All take `p_now` (default `now()`), so tests choose the time; the three
writers set `app.actor` and `app.request_id` and emit their event in the same transaction.

- `save_order_window(p_store_id, p_window_id, p_window, p_items, p_max_windows default 50, p_actor, p_request_id, p_now) returns uuid`.
  Creates a pre-order (`p_window_id` null) or replaces one of this store's live pre-orders with its items, and brings its
  future runs in line: a run still before its cutoff, with no orders and not changed by hand takes the new times, or goes
  when its day is no longer a pickup day (a run keeps its id, a customer's cart names it). Since
  `20261226110000_preorder_run_moves.sql` an abandoned checkout or a `PENDING_PAYMENT` one whose hold ran out does not
  hold a run back: the run takes the new times and those orders' `pickup_from` and `pickup_until` follow it (a late
  payment places the order at them; with a `PENDING_PAYMENT` one among them, which `confirm_payment` places even past
  the cutoff, a new pickup time makes the run's `cancel_until` the new `pickup_from`, as `change_order_window_run` sets it; a new cutoff alone leaves it), and a run such orders alone keep on a day no longer in the schedule is `skipped`
  (its `changed_at` stays null, so the day coming back clears the skip). The runs it may change are locked first, in a
  statement of their own, so a payment `confirm_payment` is placing on one (it locks the run first too) is read as paid; missing runs are added through
  `fill_order_window_runs`. `p_window` and `p_items` are the API's validated body (camelCase). Locks the store row, so one
  writer per store runs at a time. Raises `NOT_FOUND` (no such store, or not this store's live pre-order),
  `ORDER_WINDOW_LIMIT` (more than `p_max_windows` live), `ITEM_NOT_FOUND` (an item not this store's, or archived),
  `MODIFIER_NOT_FOUND` (a fixed choice that is not one of the item's live options) and `MODIFIER_CHOICE_REQUIRED` (options
  off, and a group's fixed choices fewer than its `min_select` or more than its `max_select`). With options on, the fixed
  choices are stored empty. Saving the same pre-order again changes nothing (`order_window_snapshot` is compared) and emits
  no event; otherwise emits `order_window.saved` (store as scope).
- `change_order_window_run(p_store_id, p_window_id, p_run_id, p_change, p_actor, p_request_id, p_now) returns boolean`.
  `p_change` is `{ "skipped": bool }` or the run's day and times (`pickupOn`, `opensDaysBefore`, `opensAt`,
  `cutoffDaysBefore`, `cutoffAt`, `pickupFrom`, `pickupUntil`, store-local). Locks the run (for no key update, so an order's foreign-key check never waits on it), sets
  `changed_at`. Since `20261225100000_preorder_cancel.sql` it also handles the run's orders, in the same transaction. A
  new skip first locks its live orders and then their reserved stock, each in id order, and raises
  `ORDER_WINDOW_RUN_READY` when an order is `READY`; else it cancels each `PLACED` or `PREPARING` one through
  [`cancel_order`](#cancel_order) as the store (100%, `OTHER` with a note, one `order.cancelled` each). A change of
  `pickup_from` or `pickup_until` (since `20261226110000_preorder_run_moves.sql`; a change of `cutoff_at` alone moves
  only the cutoff and keeps any `cancel_until` an earlier move set, so the free cancel ends at the later of the two) sets `cancel_until` to the new `pickup_from` when the run has
  `PENDING_PAYMENT`, `PLACED`, `PREPARING` or `READY` orders (a checkout still paying pays for a time it never saw); moves `pickup_from` and `pickup_until` of every order not `COLLECTED`, `CANCELLED`,
  `REJECTED` or `EXPIRED`; and for those three statuses moves `estimated_ready_at`, `promised_ready_at`,
  `sla_deadline` and a `READY` one's `pickup_deadline`, draws a new `business_date` and `pickup_token` when the pickup
  day changes, and emits `order.pickup_moved` (`{ orderNumber, pickupFrom, cancelUntil }`). False when it
  changes nothing (no event). Raises `NOT_FOUND`, `INVALID_STATUS_TRANSITION` (the run's pickup is over),
  `VALIDATION_ERROR` (times out of order, or the new pickup already over) and `ORDER_WINDOW_RUN_EXISTS` (another run of
  this pre-order is on that day). Emits `order_window.run_skipped` (a run newly skipped) or `order_window.run_changed`,
  with `{ windowId }` as its payload.
- `delete_order_window(p_store_id, p_window_id, p_actor, p_request_id, p_now) returns boolean`. Sets `deleted_at` and deletes
  the runs without orders whose pickup is not over (orders closed or not); a run with orders stays, so its customers still collect. False when it was already
  deleted (no event). Raises `NOT_FOUND` (another store's, or an unknown id). Emits `order_window.deleted`.
- `fill_order_window_runs(p_now, p_window_id default null) returns integer`: adds the runs every live window (or the one
  given) should have from the store's today for `site_settings.order_window_horizon_weeks` weeks, those still before their
  cutoff; an existing run is left alone (`on conflict (window_id, pickup_on) do nothing`), so a second call adds nothing.
  Returns how many it added. pg_cron runs it daily as job `fill-order-window-runs` ([JOBS.md](JOBS.md#schedules)).
- `order_window_schedule(p_window_id, p_now)` returns the dated runs of a live window (a one-off that opens "now" opens at
  `p_now`); `order_window_instant(p_day, p_days_before, p_at, p_tz)` turns a store-local day and time into an instant;
  `order_window_snapshot(p_window_id)` is the jsonb the save compares; `order_window_minute(p_days_before, p_at)` is the
  immutable ordering the table checks use. All four are `stable` or `immutable` helpers.

### Pre-order batch functions

`rearm_order_window_run()`, the trigger `order_window_runs_rearm`, clears `closed_at` and `reminded_at` on every change of
a run's `cutoff_at`, `pickup_from` or `pickup_until`, with or without orders, so it is swept again at its new times
(`20261225100000_preorder_cancel.sql`).

`20261225080100_order_window_batch.sql` (P7-B PR 13). All `EXECUTE` for `service_role` only.

- `close_order_window_runs(p_now default now(), p_limit default 200) returns integer`: sets `closed_at` on runs past their
  cutoff, oldest first, `for update skip locked`. A run with a `PENDING_PAYMENT` order waits (a checkout started before the cutoff may
  still be paying), so the count includes it; one past its hold waits until `expire_holds` abandons it, since
  `confirm_payment` refuses a late payment after the cutoff only for an `ABANDONED` order. A run that is not skipped and has `PLACED`, `PREPARING` or `READY`
  orders emits `order_window.closed` (aggregate `order_window_run`, actor `SCHEDULER`,
  `{ windowId, name, orders, pickupFrom, closedAt }`; `closedAt` since `20261225100000_preorder_cancel.sql`, so the
  worker drops the notice of a close the run has since replaced). Returns how many it closed.
- `remind_order_window_pickups(p_now default now(), p_limit default 200) returns integer`: for runs not skipped, not yet
  reminded, whose pickup starts within `site_settings.pickup_reminder_minutes` and has not ended, sets `reminded_at` and
  emits one `order.pickup_soon` (`{ orderNumber, status, windowRunId }`) per `PLACED`, `PREPARING` or `READY` order.
  Returns how many runs.
- `run_prep_list(p_store_id, p_run_id, p_statuses)`: a row per item over the run's orders in `p_statuses`:
  `menu_item_id`, `name`, `quantity`, `options` (`[{group, name, quantity}]`), `notes` (each noted line's text) and
  `note_groups` (`[{note, quantity, tokens}]`, since `20261226140000_prep_list_note_groups.sql`: by trimmed note, case as
  written, most units first; `tokens` are those orders' pickup tokens, shortest first then by text).
- `rearm_order_window_run()`, the trigger `order_window_runs_rearm`: a change of `cutoff_at`, `pickup_from` or
  `pickup_until` clears `closed_at` and `reminded_at`, whether or not orders hold places in the run (since
  `20261225100000_preorder_cancel.sql`; before it, only while none did).
- `transition_run_orders(p_store_id, p_run_id, p_next_status, p_actor, p_request_id) returns integer`: moves every order of
  the run to `PREPARING` (from `PLACED`) or `READY` (from `PREPARING`) through
  [update_order_status](#update_order_status), locked in id order, in one transaction: one event per order moved, none for
  an order elsewhere. Returns how many moved. Another `p_next_status` is a plain exception. Raises `NOT_FOUND` (not this
  store's run) and `INVALID_STATUS_TRANSITION` (before the cutoff).

### Analytics functions

`20261225120200_analytics_rollups.sql`; the figures are [ANALYTICS.md](ANALYTICS.md)'s.

- `analytics_day_orders(p_store_id uuid, p_date date) returns setof orders`: the paid orders of one store-day.
- `rebuild_store_day(p_store_id uuid, p_date date) returns void`: replaces the day's rows in the three rollup tables,
  under an advisory lock on the store-day.
- `rebuild_dirty_days(p_limit integer default 200) returns integer`: takes dirty days (`skip locked`), rebuilds them in
  `(store_id, business_date)` order and returns how many.
- `rebuild_yesterday(p_now timestamptz default now()) returns integer`: yesterday, by each store's zone, for every
  store but brand templates.
- Both markers and the `orders_analytics_day_moved` trigger first take the store's advisory lock
  (`analytics_dirty:<store id>`, held to commit; every store's in id order when `p_store_id` is null), so day-marking
  for one store runs one transaction at a time and two run moves cannot deadlock on the dirty keys.
- `mark_analytics_dirty(p_store_id uuid, p_from date, p_to date default null) returns integer`: marks a range for one
  store, or every store when `p_store_id` is null; `p_to` defaults to today or the furthest `business_date`.
- `mark_analytics_order(p_order_id uuid) returns void`: marks that order's store-day and the customer's next paid day at that store (its `new_customers` may change); nothing for a missing order.

The reads (`20261226150000_analytics_reads.sql`, P7 PR 07): `stable`, `security invoker`, `service_role` only, for the
read API ([ANALYTICS.md](ANALYTICS.md#reading-a-range)). A store's days are a plain select of `analytics_store_daily`.

- `analytics_store_items(p_store_id uuid, p_from date, p_to date, p_bottom boolean, p_limit integer)`: per dish over
  the range, `(menu_item_id, name, qty_sold, gross_sales_paise, qty_refunded)`, most portions first (fewest with
  `p_bottom`, which adds the live dishes that sold nothing), ties by name.
- `analytics_store_hours(p_store_id uuid, p_from date, p_to date)`: the 24 hours, `(hour, orders, avg_prep_minutes)`,
  zeros filled, the average weighted by orders.
- `analytics_store_payouts(p_store_id uuid, p_from date, p_to date)`: the store's `VENDOR_PAYABLE` by business day of
  the transaction, `(business_date, credited_paise, debited_paise)`; only days with a movement.
- `analytics_vendor_balance(p_store_id uuid) returns bigint`: that account's credits less debits; 0 without one.
- `analytics_brand_summary(p_brand_id uuid, p_from date, p_to date)`: each branch (not the template) with its range's
  additive sums, `(store_id, name, slug, orders_paid, …, rating_sum)`; one primary-key range of `analytics_store_daily`
  per branch.

### reset_demo_orders

`reset_demo_orders()` (plpgsql, definer, `service_role` only; last rewritten by `20261225120200_analytics_rollups.sql`) refuses
unless `database_environment` has a row, then truncates the analytics rollups and `analytics_dirty`, `item_ratings`, `store_reviews`, `rating_aggregates`, `ledger_entries`, `ledger_transactions`, `ledger_accounts`,
`refunds`, `complaints`, `payments`, `order_item_modifiers`, `order_items` and `orders` with `restart identity` (`payment_events` stays: it is not an order's table; rewritten by `20261220100300_payment_events.sql`), and puts the platform's five empty
accounts back (see `ledger_accounts`). The next order is #1001 again. The ledger
goes with the orders because a truncate of `orders` is refused while anything references them. It gets past the two
ledger truncate guards by disabling `ledger_entries_no_truncate` and `ledger_transactions_no_truncate` inside its own
transaction and enabling them again before it returns; a failure rolls the disable back. `security definer` because
restarting the identity sequences and altering triggers need the owner. Used only by the demo seed and the tests; the
seed also refuses production itself (see [DEPLOYMENT.md](DEPLOYMENT.md#seeding)). Raises (`P0001`):

| Message              | When                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `DEMO_RESET_REFUSED` | `database_environment` has no row (an unmarked database is treated as production); `hint` says so, no detail |

### post_journal

```sql
post_journal(
  p_kind text,                    -- 'PAYMENT_CONFIRMED'; ^[A-Z][A-Z_]{1,39}$
  p_order_id uuid,                -- null for a posting that belongs to no order
  p_lines jsonb,                  -- [{ "account", "storeId"?, "direction", "amountPaise" }, ...], two lines or more
  p_idempotency_key text,         -- 1 to 200 characters
  p_external_ref text default null -- the gateway's payment, refund or payout id, 1 to 200 characters
) returns uuid                    -- the transaction's id
```

`security definer`, `service_role` only (`20261130091824_ledger.sql`, P5 PR 03): the only writer of the ledger. It
inserts one `ledger_transactions` row and its `ledger_entries` in one transaction. `confirm_payment`, `request_refund`, `mark_refund_processed` and `cancel_order` (a kept fee) call it. The
accounts and the posting rules are in [PAYMENTS.md](PAYMENTS.md#the-ledger). A line is `account` (a
`ledger_account_type`), `direction` (`DEBIT` or `CREDIT`), `amountPaise` (a whole number, 1 to 1,000,000,000) and
`storeId`, which a `VENDOR_PAYABLE` line must carry (an existing store) and every other line must not. A store's
`VENDOR_PAYABLE` is made on its first posting; the platform's five accounts exist already (see `ledger_accounts`).

Idempotent by key: a repeat returns the first transaction's id and posts nothing. A concurrent repeat waits on the
unique key until the first commits, then finds it. A repeat is matched on kind and order, not line by line. Raises
(`P0001`; any refusal leaves nothing behind):

| Message             | When                                                                                                                                                                                                                                                                                                                           | `detail`                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `LEDGER_INVALID`    | bad arguments (kind, key, ref, fewer than two lines), an unknown order, a malformed line, unknown account, bad amount, a missing, unknown or unexpected `storeId`, or `VENDOR_PAYABLE` lines naming two stores (`stores`: one store per posting, so two postings never create stores' accounts in opposite order and deadlock) | `{ reason: 'arguments' \| 'order' \| 'line' \| 'amount' \| 'store' \| 'stores', line? }` |
| `LEDGER_UNBALANCED` | the debits and the credits differ                                                                                                                                                                                                                                                                                              | `{ debitPaise, creditPaise }`                                                            |
| `LEDGER_KEY_REUSED` | the key was posted already for another kind or order                                                                                                                                                                                                                                                                           | `{ transactionId }`                                                                      |

These codes are SQL codes, not API error codes: no route reads the ledger yet, so none is in `ErrorCode`.

### ledger_integrity

`ledger_integrity() returns table (violation text, ref_id uuid, detail jsonb)` (sql, stable, invoker, `service_role`
only) returns one row per broken invariant; no rows is healthy. The money functions' tests call it at their end, and
the reconciler will run it nightly (P5 PR 21).

### set_cancellation_policy

`set_cancellation_policy(p_store_id uuid, p_template text, p_rules jsonb, p_summary text, p_actor jsonb default null,
p_request_id text default null) returns integer` (plpgsql, definer, `service_role` only;
`20261130143724_cancellation_policies.sql`, P5 PR 04) writes the store's next version and makes it the active one,
retiring the last. It locks the store row (`for no key update`), so two saves never take the same version. A policy
equal to the active one (template, rules and summary) changes nothing, emits nothing and returns the active version.
Otherwise the insert leaves one `cancellation_policy.changed` audit row, and it emits `policy.changed` (`store`,
`{ version }`); it returns the new version. An unknown store raises `NOT_FOUND`. The rules are checked by the API
(`domain/cancellation.ts` `validateRules`) before they reach it; the table only bounds their size.

| `violation`              | `ref_id`    | Meaning                                                                                                                                                                                                                            |
| ------------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNBALANCED_TRANSACTION` | transaction | debits differ from credits, or fewer than two entries; `detail { debitPaise, creditPaise, entries }`                                                                                                                               |
| `NEGATIVE_BALANCE`       | account     | `CUSTOMER_FUNDS` or `REFUNDS_PAYABLE` below zero; `detail { type, balancePaise }`                                                                                                                                                  |
| `ORDER_FUNDS_MISMATCH`   | order       | an order with postings holds the wrong `CUSTOMER_FUNDS` for its status: all of `total_paise` while it is `AWAITING_ACCEPTANCE`, `PLACED`, `PREPARING` or `READY`, nothing otherwise; `detail { status, heldPaise, expectedPaise }` |

### emit_event

```sql
emit_event(
  p_type text,              -- 'order.ready'
  p_aggregate_type text,    -- 'order'
  p_aggregate_id uuid,
  p_store_id uuid,
  p_payload jsonb,          -- ids and statuses only
  p_actor jsonb,            -- { type, id, role }
  p_request_id text
) returns uuid              -- the new domain_events id
```

Inserts the `domain_events` row, then `pgmq.send`s
`{ eventId, type, aggregateId, storeId, payload, actor, requestId, occurredAt }` once to each distinct queue
subscribed to `p_type` or to its family (`split_part(p_type, '.', 1) || '.*'`). It runs in the caller's transaction.
`security definer` because the queue tables belong to the migration's role, not to `service_role`.

### Order deadlines

`20261221160000_order_deadlines.sql` (P5 PR 18; [PAYMENTS.md](PAYMENTS.md#the-promise-and-its-breach) explains the flow). All are
`service_role` only.

- `post_order_settled(p_order_id uuid) returns boolean` (invoker): locks the order. Returns false when `settled_at` is
  already set. Raises `NOT_FOUND`, and `INVALID_STATUS_TRANSITION` (`{ orderNumber, status }`) unless the status is
  `COLLECTED` or `EXPIRED`. When a payment is `PAID` or `PARTIALLY_REFUNDED` it sums the order's `CUSTOMER_FUNDS` balance
  (its payment less refunds and fees already taken out) and, if positive, posts `ORDER_SETTLED` (key
  `ORDER_SETTLED:<order>`): debit `CUSTOMER_FUNDS`, credit the store's `VENDOR_PAYABLE` (held less commission) and
  `PLATFORM_REVENUE` (`round(held × commission_bps / 10000)`), zero lines left out. It then sets `settled_at = now()`
  (for an order with no money as well) and returns true.
- `expire_order(p_order_id uuid, p_actor jsonb default null, p_request_id text default null) returns boolean`: `READY` to
  `EXPIRED` through `update_order_status` (event `order.expired`), then `post_order_settled`. False for a repeat.
- `detect_sla_breaches(p_now timestamptz default now(), p_limit integer default 200) returns integer`: selects up to
  `p_limit` `PLACED` or `PREPARING` orders with `sla_breached_at is null and sla_deadline <= p_now`, oldest first, `for
update skip locked`; sets `sla_breached_at = p_now` and emits `order.sla_breached` (`{ orderNumber, status }`, actor
  `SCHEDULER`). Returns how many it flagged.
- `expire_pickup_windows(p_now timestamptz default now(), p_limit integer default 200) returns integer`: selects up to
  `p_limit` `READY` orders with `pickup_deadline <= p_now`, oldest first, `for update skip locked`, and calls
  `expire_order` with actor `SCHEDULER`. Returns how many it expired.
- `queue_send_delayed(p_queue text, p_message jsonb, p_delay_seconds integer) returns bigint` (`security definer`): a
  `pgmq.send` the worker reads only after the delay; raises `VALIDATION_ERROR` outside 0 to 86400 seconds, and for any
  queue but `q_notifications` or any message whose `type` is not `pickup.reminder` or (since
  `20261226130000_review_reads.sql`) `review.prompt` (everything else goes through `emit_event`, which records the event
  and routes it by subscription).
- `process_heartbeats` (RLS on, `service_role` only): one row per process, `process` (`api`, `worker` or `reconciler`
  since `20261222091000_reconciliation_queue.sql`, the primary key), `version`, `capabilities text[]` and `seen_at`. Written by `record_heartbeat(p_process text, p_version text,
p_capabilities text[]) returns void` (an upsert, `seen_at = now()`), every 30 s from each process
  (`utils/heartbeat.ts`).
- `processes_handle(p_needs text[], p_max_age interval default '2 minutes') returns boolean` (stable): true when every
  need, `'<process>:<capability>'`, has that process's row seen within `p_max_age` and listing the capability.
- pg_cron: `sla-breaches` and `pickup-windows`, each every minute, jobs of their own rather than lines in
  `run_order_deadlines()`, each gated on `processes_handle` (`select … where processes_handle(…)`): a breach waits for an API that
  honours its cancel (`api:cancel.sla_breach`), an expiry for a worker that tells the customer (`worker:order.expired`)
  ([JOBS.md](JOBS.md#jobs-that-wait-for-their-processes)).
- The `READY` backfill runs with `orders_set_updated_at` off, so `updated_at` keeps when each order last moved.

**Decision.** Context: the plan put both sweeps inside `run_order_deadlines()` and added a `ready_order` function.
Decision: a cron job per sweep (as `acceptance-deadlines`), and `update_order_status` itself records the window on
`READY`. Consequence: a failing sweep cannot undo the minute's expired holds, and every path to `READY`, the API
deployed before this one included, starts the counter's clock.

### Queue wrappers

`security definer`, schema-qualified `pgmq.*` calls, the only way into the queues ([JOBS.md](JOBS.md)).

| Function                                                               | Does                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `queue_read(p_queue, p_vt_seconds, p_qty, p_poll_seconds)`             | up to `p_qty` messages `(msg_id, read_ct, enqueued_at, message)`, each hidden for `p_vt_seconds`; waits up to `p_poll_seconds` for the first (`pgmq.read_with_poll`), `0` returns at once (`pgmq.read`)                                                                                                                                                           |
| `queue_delete(p_queue, p_msg_id)`                                      | deletes a handled message; `false` if it was already gone                                                                                                                                                                                                                                                                                                         |
| `queue_retry(p_queue, p_msg_id, p_delay_seconds)`                      | hides the message for `p_delay_seconds` more (`pgmq.set_vt`); its next read has `read_ct + 1`                                                                                                                                                                                                                                                                     |
| `queue_dead_letter(p_queue, p_msg_id, p_message, p_attempts, p_error)` | deletes the message and, only if it was still there, inserts a `job_failures` row and returns whether it did (a message another reader already handled is never dead-lettered)                                                                                                                                                                                    |
| `queue_metrics(p_queue)`                                               | `(queue_length, oldest_msg_age_sec)` from `pgmq.metrics`                                                                                                                                                                                                                                                                                                          |
| `resolve_job_failure(p_id, p_replay, p_resolved_by)`                   | closes a `job_failures` row (`resolved_at`, and `resolved_by` when the operator gives their profile id), sending its `message` back to `queue_name` first when `p_replay`; returns `false` for a row already closed, which it leaves alone (so a second call never replays twice); `NOT_FOUND` for an unknown id. Run by an operator ([JOBS.md](JOBS.md#runbook)) |

### purge_domain_events

`purge_domain_events(p_now timestamptz default now(), p_keep interval default '30 days') returns integer` deletes
the events older than `p_now - p_keep` and returns how many. pg_cron runs it nightly at 21:17 UTC (02:47 IST) as job
`purge-domain-events`; tests pass `p_now` instead of back-dating rows.

### touch_session

`touch_session(p_session_id uuid, p_user_id uuid, p_idle interval, p_now timestamptz default now()) returns boolean`
records a use of a sign-in. A live session (one in `auth.sessions`) never seen (one signed in before the table
existed starts its clock here) or last seen within `p_idle` returns true and moves `last_seen_at` to `p_now` (never
backwards). One idle longer returns false and is left as it was, so it stays refused. A session gone from
`auth.sessions` (signed out, revoked or removed by Supabase Auth) returns false and writes nothing, row or no row: its
access token is valid for up to an hour after its refresh token dies, and once the purge drops its row it would
otherwise count as never seen. Security definer, because `auth.sessions` is readable by the owner (`postgres`) and not
by `service_role`. `requireAuth` passes `SESSION_IDLE_DAYS` as `p_idle` and revokes a refused session
([API.md](API.md#authentication)).

### Reconciliation functions

`20261222091000_reconciliation_queue.sql` (P5 PR 20) and `20261222091100_reconciliation.sql` (P5 PR 21); what they are
for: [PAYMENTS.md](PAYMENTS.md#reconciliation). All are `security definer`, `EXECUTE` for `service_role` only, and set
`app.actor` (the reconciler passes `{ "type": "RECONCILER" }`, the default).

- `emit_recon_sweep() returns uuid` and `emit_recon_settlement(p_now default now(), p_catch_up default true) returns
uuid`: emit `recon.sweep` and `recon.settlement` (`{ day }`: yesterday in India, plus, with `p_catch_up`, one for each
  of the three days before it, since `20261223010000_settlement_catch_up.sql`; it returns yesterday's event id) as
  `SCHEDULER`; pg_cron jobs `recon-sweep` (`*/10 * * * *`) and
  `recon-settlement` (`7 22 * * *` UTC, 03:37 IST), each gated on a reconciler's heartbeat
  (`processes_handle(array['reconciler:recon.sweep'])`, `…recon.settlement`;
  [JOBS.md](JOBS.md#jobs-that-wait-for-their-processes)).
- `settle_unsettled_orders(p_now, p_after interval, p_limit, p_actor) returns integer`: `post_order_settled` for each
  `COLLECTED` or `EXPIRED` order with `settled_at` null and `updated_at` at least `p_after` before `p_now`, locked with
  `skip locked`. Returns how many it settled.
- `post_late_gateway_fees(p_gst_bps, p_limit, p_actor default {"type": "RECONCILER"}) returns integer`
  (`20261222110000_late_gateway_fees.sql`): for each order a `STATE_MISMATCH` payment item with a fee points at whose
  payment is now paid and which has no `GATEWAY_FEE:<order>` posting, posts the fee and its GST as `record_settlement`
  does for a matched one, and closes that open `recon_exceptions` row with a note. Returns how many it posted.
- `requeue_refund(p_refund_id, p_actor) returns boolean`: emits `refund.requested` again for a `REQUESTED` or
  `PROCESSING` refund (locked with `skip locked`) when no `refund.requested` for it is in `pgmq.q_q_payments`. True when
  it emitted.
- `record_unrefunded_orders(p_limit default 100) returns table (exception_id, order_id, order_number)`: records a
  `PAID_ORDER_NOT_REFUNDED` exception, once ever per order, for each `REJECTED` or `CANCELLED` order whose payment is
  `PAID` with no refund and no `CANCELLATION_FEE` posting; returns those recorded now.
- `record_settlement(p_provider, p_day, p_from, p_to, p_report jsonb, p_gst_bps, p_actor) returns jsonb`: one night's
  match in one transaction (the run, its items, `GATEWAY_FEE` postings, `ledger_integrity()`, the exceptions). Null when
  the run exists; otherwise `{ runId, matched, mismatched, feePaise, exceptions }` with the exceptions recorded now.
- `resolve_recon_exception(p_id, p_note, p_actor, p_request_id) returns boolean`: resolves an open exception; false for
  one already resolved. Raises `NOT_FOUND`.
- `retry_refund(p_refund_id, p_actor, p_request_id) returns boolean`: `MANUAL_REVIEW` → `REQUESTED` and
  `refund.requested`; false for one `REQUESTED` or `PROCESSING`. Raises `NOT_FOUND` and `INVALID_STATUS_TRANSITION`
  (`PROCESSED`).

### fake_gateway_refund

`fake_gateway_refund(p_id uuid, p_refund_id text, p_amount_paise bigint) returns jsonb` (plpgsql, invoker,
`service_role` only; the fake's `refund`) records a refund of one `fake_gateway_orders` row under its row lock, so two
refunds of one order cannot both pass the total check. It returns `{ amountPaise, status: 'PROCESSED', processedAt }` (`processedAt` since `20261222091100_reconciliation.sql`,
the day the refund is on in the fake's settlement report). A repeat of
`p_refund_id` returns the first refund and changes nothing. Raises (`P0001`):

| Message               | When                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_FOUND`           | no order has `p_id`; `detail { id }`                                                                                                   |
| `FAKE_REFUND_REFUSED` | the order is not `PAID`, `p_amount_paise` is 0 or less, or the refunds would pass `amount_paise`; `detail { status, refundablePaise }` |

The adapter turns both into a non-retryable `IntegrationError`. `FAKE_REFUND_REFUSED` is the fake's own code, not an
API error code: it never reaches a client.

### purge_fake_gateway_orders

`purge_fake_gateway_orders(p_now timestamptz default now(), p_keep interval default '7 days') returns integer` (sql,
invoker, `service_role` only) deletes the rows created before `p_now - p_keep` and returns how many. A week is longer
than any hold, refund retry or reconciliation window that reads these rows. pg_cron runs it nightly at 21:47 UTC (03:17 IST) as job
`purge-fake-gateway-orders` ([JOBS.md](JOBS.md#schedules)).

### create_notification

`create_notification(p_user_id, p_store_id, p_event_id, p_type, p_title, p_body, p_data, p_push, p_occurred_at,
p_request_id default null) returns boolean` (plpgsql, security definer, `service_role` only;
`20261203044412_notifications.sql`) is the only writer of `notifications` and of the pushes a row queues. In one
transaction it inserts the row (`on conflict (event_id, user_id) do nothing`) and, when `p_push`, sends one `push.send`
message to `q_notifications` per live `push_subscriptions` row of the user. The message has the outbox's shape
([JOBS.md](JOBS.md#notifications)): `eventId`, `type` `push.send`, `aggregateId` (the notification id), `storeId`,
`payload { notificationId, subscriptionId }`, `actor` null, `requestId`, and `occurredAt` (the event's, so the push
handler's staleness rule measures from the event). Returns `true` when it wrote the row and `false` for a repeat,
which queues nothing. It raises no `P0001` message. Security definer because the queue tables belong to the
migration's role.

### purge_notifications

`purge_notifications(p_now timestamptz default now(), p_keep interval default '30 days') returns integer` (sql,
invoker, `service_role` only) deletes the notifications created before `p_now - p_keep` and returns how many. pg_cron
runs it nightly at 21:22 UTC (02:52 IST) as job `purge-notifications`, between `purge-domain-events` and
`purge-session-activity` ([JOBS.md](JOBS.md#schedules)). Tests pass `p_now`. A `push.send` for a purged row is skipped.

### purge_session_activity

`purge_session_activity() returns integer` deletes the rows whose session is no longer in `auth.sessions` (signed out,
revoked or cleaned up by Supabase Auth, so it can never be refreshed again) and returns how many. It never purges by
age: a live session without a row counts as never seen, so dropping a live session's row would accept its refresh token again
after any idle time. Security definer, because `auth.sessions` is readable by the owner (`postgres`) and not by
`service_role`. pg_cron runs it nightly at 21:27 UTC (02:57 IST) as job `purge-session-activity`.

### audit_row_change

The audit trigger (`20261101201251_audit_log.sql`). Its arguments are the action, then the watched columns, or `*` for
every column but `updated_at` and `updated_by`. It writes one `audit_log` row holding `{ column: [old, new] }` for the
watched columns that changed, and none when nothing watched changed (a save of the same values, a repeated
transition). The actor, first match wins:

1. `app.actor` / `app.request_id`, set by a transition function (`create_checkout`, `update_order_status`);
2. the `x-actor` / `x-request-id` headers of a table write through the Data API: PostgREST hands each request's headers
   to its transaction as `request.headers`, and `settings.service.updateSettings` and `flags.service.setFlag` set both. Only the secret key can
   write an audited table, so the browser cannot claim an actor;
3. otherwise `SYSTEM`, with no request id: the SQL editor, the seed, a migration.

`entity_id` is the row's `id`, or its `key` when the row has none (`feature_flags`; `20261102110856_feature_flags.sql`
redefines the function with `coalesce(id, key)`, same signature, so the revokes stay).

`store_id` is the row's `store_id`, or, for a `stores` row, its own `id` (`20261111094853_brands_and_stores.sql` redefines the function again, same signature).

`20261111123222_store_memberships.sql` redefines it once more (same signature) so inserts and deletes are audited too: an insert is recorded as `[null, value]` pairs and a delete as `[value, null]` pairs, and the store and entity id come from whichever row exists. `actor_role` is the actor's `storeRole` (the store role of a store-scoped request) when present, else its `role`.

The actor is parsed only for a real change; one that does not parse, or names an unknown `actor_type`, fails the write
on purpose. The API vouches for the actor it sends: the secret key cannot write `audit_log`, but it chooses whom a
change is attributed to. An audited table is therefore written through a transition function or with those two headers; `updated_by` is
never read (a later SQL edit would carry the last admin's id).

## Row-level security and grants

- RLS is enabled on every table (`site_settings`, the outbox tables, `audit_log`, `feature_flags`, `session_activity` and `fake_gateway_orders` included, each by the migration
  that creates it). There are no policies.
- `revoke all` on every table from `anon` and `authenticated`.
- Default privileges for role `postgres` in `public`: new tables grant nothing to `anon`/`authenticated`, and new
  functions grant no `EXECUTE` to `public`, `anon` or `authenticated`. This is why the `20260927094610` migration did
  not need its own `revoke`/`grant` for functions — it adds no new function — but still revokes table privileges for
  `site_settings` explicitly, matching every other table.
- `EXECUTE` on every function is revoked from `public`, `anon` and `authenticated`, then granted to `service_role`
  for all but the trigger functions.
- `anon` and `authenticated` have no `USAGE` on the `pgmq` or `cron` schema, and neither schema is exposed through
  the Data API (`api.schemas` in `server/supabase/config.toml`).
- `server/test/api/database-lockdown.test.ts` checks all of the above from the catalogs, for every table and function,
  so a migration that forgets its RLS or revoke fails CI.
- `service_role`'s table privileges are left as Supabase grants them, except on `audit_log`: `select` only. The
  trigger writes it as the owner, so the secret key can neither forge, change nor delete a row, and the
  `audit_log_no_change` / `audit_log_no_truncate` triggers refuse even the owner (`server/test/api/audit.test.ts`). The
  API connects as `service_role` (the secret key), which bypasses RLS.
- The ledger tables (`ledger_accounts`, `ledger_transactions`, `ledger_entries`), the view `ledger_balances` and
  `database_environment` are `select` only for `service_role` too. `post_journal` (security definer) is the only
  writer of the ledger, and `ledger_*_no_change` / `ledger_*_no_truncate` refuse even the owner
  (`server/test/api/ledger.test.ts`). Nothing but the owner writes `database_environment`, so the secret key cannot
  mark production as resettable.
- `accept_order`, `reject_order` and `expire_acceptance` are `EXECUTE` for `service_role` only; `return_order_stock` has no grant (`reject_order` is its only caller).
- `mark_email_verified` is `EXECUTE` for `service_role` only; `hook_before_user_created` for `supabase_auth_admin` only.
- `close_order_window_runs`, `remind_order_window_pickups` and `transition_run_orders` are `EXECUTE` for `service_role` only; the
  `order-window-close` and `order-window-remind` cron jobs run the first two as the migration's role.
- `create_checkout`, `abandon_checkout` and `expire_holds` are `EXECUTE` for `service_role` only. `run_order_deadlines` and
  `purge_cron_history` have no grant at all: the `order-deadlines` and `purge-cron-history` cron jobs run them as the
  migration's role.
- `store_token_counters` is `select`, `insert` and `update` for `service_role` only; `business_date`, `next_pickup_token` and `collect_order` are `EXECUTE` for `service_role` only.
- `notifications` and `push_subscriptions` are `select`, `insert`, `update` and `delete` for `service_role` only;
  `create_notification` and `purge_notifications` are `EXECUTE` for `service_role` only.
- `payments` is `select` only for `service_role`; `attach_payment` (security definer, `EXECUTE` for `service_role` only) is
  its only writer (`server/test/api/checkout.test.ts`); `confirm_payment` and `mark_payment_failed` change its state.
- `refunds` is `select` only for `service_role`: `request_refund`, `begin_refund_attempt`, `mark_refund_processed` and
  `mark_refund_retry` (all security definer, `EXECUTE` for `service_role` only) are its only writers
  (`server/test/api/refunds.test.ts`). `payment_events` is `select` and `update` for `service_role` (the handler stamps
  `processed_at` and `outcome`); `record_payment_event` is its only inserter, `purge_payment_events` its only deleter.
  `give_pickup_token` has no grant at all: only `confirm_payment` calls it.
- `cancellation_policies` is `select` only for `service_role` as well: `set_cancellation_policy` (security definer) is
  its only writer, and `cancellation_policies_keep_versions` refuses even the owner an edit of a version
  (`server/test/api/cancellation-policy.test.ts`).
- `order_windows`, `order_window_items` and `order_window_runs` are `select`, `insert`, `update` and `delete` for `service_role` only; the eight [order window functions](#order-window-functions) are `EXECUTE` for `service_role` only. The `fill-order-window-runs` cron job runs `fill_order_window_runs()` as the migration's role.
- `announcements` is `select`, `insert`, `update` and `delete` for `service_role` only; `trending_items` is `EXECUTE` for `service_role` only.
- `cart_handoffs` is `select`, `insert`, `update` and `delete` for `service_role` only; `claim_cart_handoff`, `link_whatsapp_from_order`, `purge_cart_handoffs` and `apply_chat_turn` are `EXECUTE` for `service_role` only.

What this means for callers is in [PERMISSIONS.md](PERMISSIONS.md#database).
