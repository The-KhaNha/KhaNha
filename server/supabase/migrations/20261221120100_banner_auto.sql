-- The banner's automatic slides (P7-B.4, P7-B PR 16), worked out from what a store already keeps: closes soon, open
-- late today, pre-orders open, new on the menu, trending. Built by server/src/domain/banner.ts.

-- When an item was added, for "New on the menu". Null for every item that existed before this column: an old item is
-- never new. Rows made from now on get the default.
alter table public.menu_items add column created_at timestamptz;
alter table public.menu_items alter column created_at set default now();

-- The automatic slides this café switched off (the names domain/banner.ts uses).
alter table public.stores
  add column banner_auto_off text[] not null default '{}'
    constraint stores_banner_auto_off_check
    check (banner_auto_off <@ array['CLOSING_SOON', 'OPEN_LATE', 'PREORDER', 'NEW', 'TRENDING']);

-- From 20261220170000_store_settings_audit_all.sql; new: banner_auto_off.
drop trigger stores_settings_audit on public.stores;
create trigger stores_settings_audit
  after update of max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close,
    staff_can_edit_stock, prep_group_minutes, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders,
    eta_queue_minutes, eta_buffer_minutes, eta_max_minutes, acceptance_mode, acceptance_timeout_seconds,
    sla_buffer_minutes, banner_auto_off
  on public.stores
  for each row execute function public.audit_row_change(
    'store_settings.changed', 'max_quantity_per_item', 'low_stock_threshold', 'staff_order_list_limit',
    'last_order_minutes_before_close', 'staff_can_edit_stock', 'prep_group_minutes', 'eta_base_minutes',
    'eta_extra_item_minutes', 'eta_parallel_orders', 'eta_queue_minutes', 'eta_buffer_minutes', 'eta_max_minutes',
    'acceptance_mode', 'acceptance_timeout_seconds', 'sla_buffer_minutes', 'banner_auto_off'
  );

alter table public.site_settings
  add column new_item_days integer not null default 7 check (new_item_days between 1 and 30),
  add column trending_window_minutes integer not null default 120 check (trending_window_minutes between 30 and 720),
  add column trending_min_orders integer not null default 5 check (trending_min_orders between 2 and 100);

-- The store's items in the most placed orders since `p_since`, each in at least `p_min_orders` of them: item totals
-- only, nothing about who ordered. A cancelled or unpaid order does not count.
create function public.trending_items(p_store_id uuid, p_since timestamptz, p_min_orders integer, p_limit integer)
returns table (menu_item_id uuid, orders bigint)
language sql
stable
set search_path = ''
as $$
  select oi.menu_item_id, count(distinct o.id) as orders
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
   where o.store_id = p_store_id
     and o.created_at >= p_since
     and o.status in ('PLACED', 'PREPARING', 'READY', 'COLLECTED')
     -- An item taken off the menu (archived) never uses up a slot.
     and exists (select 1 from public.menu_items mi where mi.id = oi.menu_item_id and mi.archived_at is null)
   group by oi.menu_item_id
  having count(distinct o.id) >= p_min_orders
   order by orders desc, oi.menu_item_id
   limit p_limit;
$$;
revoke execute on function public.trending_items(uuid, timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.trending_items(uuid, timestamptz, integer, integer) to service_role;
