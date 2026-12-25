-- "Your usuals" (P7.6): the items one customer orders again and again at one store, first on its menu.

alter table public.site_settings
  add column usuals_min_orders integer not null default 2 check (usuals_min_orders between 1 and 10),
  add column usuals_half_life_days integer not null default 30 check (usuals_half_life_days between 7 and 180);

-- The caller's own COLLECTED orders at this store in the last 90 days, each order counted once per item and weighted
-- by exp(-age in days / usuals_half_life_days), so recent habits outrank old ones. Only what can be bought now comes back.
create function public.user_top_items(p_user_id uuid, p_store_id uuid, p_limit integer, p_now timestamptz default now())
returns table (menu_item_id uuid, order_count integer)
language sql
stable
set search_path = ''
as $$
  with ordered as (
    select oi.menu_item_id, o.created_at
      from public.orders o
      join public.order_items oi on oi.order_id = o.id
     where o.user_id = p_user_id
       and o.store_id = p_store_id
       and o.status = 'COLLECTED'
       and o.created_at > p_now - interval '90 days'
       and o.created_at <= p_now
     group by oi.menu_item_id, o.id
  )
  select r.menu_item_id, count(*)::integer
    from ordered r
    join public.menu_items mi on mi.id = r.menu_item_id
    -- Only at a store customers can order from now: a store taken back to DRAFT (or suspended) shows nobody its items.
    join public.stores st on st.id = mi.store_id and st.status = 'ACTIVE'
   cross join public.site_settings s
   where mi.store_id = p_store_id
     and mi.archived_at is null
     and mi.is_available
     and (mi.stock_quantity is null or mi.stock_quantity > 0)
   group by r.menu_item_id, s.usuals_min_orders, s.usuals_half_life_days
  having count(*) >= s.usuals_min_orders
   order by sum(exp(-extract(epoch from (p_now - r.created_at)) / 86400 / s.usuals_half_life_days)) desc, r.menu_item_id
   limit p_limit;
$$;
revoke execute on function public.user_top_items(uuid, uuid, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.user_top_items(uuid, uuid, integer, timestamptz) to service_role;

insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'usuals',
  'Signed-in customers see the dishes they order most at a café first on its menu, under "Your usuals". When off, the menu looks the same for everyone.',
  false,
  true
);
