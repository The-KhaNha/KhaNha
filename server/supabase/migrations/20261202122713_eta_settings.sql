-- P6 PR 1 (P6.1): the wait. Six store settings feed domain/eta.ts (the API computes the estimate; SQL only bounds
-- what it is given), each menu item may take longer than the store's base, and place_order takes the promised
-- minutes the API computed for this cart instead of the store's fixed prep_time_max_minutes.

alter table public.stores
  add column eta_base_minutes integer not null default 15 check (eta_base_minutes between 1 and 120),
  add column eta_extra_item_minutes integer not null default 1 check (eta_extra_item_minutes between 0 and 10),
  add column eta_parallel_orders integer not null default 2 check (eta_parallel_orders between 1 and 20),
  add column eta_queue_minutes integer not null default 3 check (eta_queue_minutes between 0 and 20),
  add column eta_buffer_minutes integer not null default 3 check (eta_buffer_minutes between 0 and 30),
  add column eta_max_minutes integer not null default 90 check (eta_max_minutes between 10 and 240);

-- Each store starts from the wait it advertised, inside the new bounds, and never promises less than its base.
update public.stores
   set eta_base_minutes = least(greatest(prep_time_max_minutes, 1), 120),
       eta_max_minutes = greatest(90, least(greatest(prep_time_max_minutes, 1), 120));

alter table public.stores
  add constraint stores_eta_max_not_below_base check (eta_max_minutes >= eta_base_minutes);

alter table public.menu_items
  add column prep_offset_minutes integer not null default 0 check (prep_offset_minutes between 0 and 60);

drop function public.place_order(
  uuid, uuid, text, public.payment_status, jsonb, text, text, uuid, jsonb, text, boolean
);

-- place_order, from its last body (20261201094709_checkout_holds.sql); new: p_promised_minutes, the estimate the
-- API made for this cart and queue (domain/eta.ts). Bounded here (1 to 600); null or outside the bounds keeps the
-- store's fixed prep_time_max_minutes, which is also what an API that does not send it gets.
create function public.place_order(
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

  update public.orders
     set status = 'PLACED', payment_status = p_payment_status, hold_expires_at = null,
         estimated_ready_at = case
           when p_promised_minutes between 1 and 600 then now() + make_interval(mins => p_promised_minutes)
           else estimated_ready_at
         end
   where id = v_order_id
  returning order_number into v_order_number;

  perform public.emit_event(
    'order.placed', 'order', v_order_id, p_store_id,
    jsonb_build_object('orderNumber', v_order_number),
    p_actor, p_request_id
  );
  return v_order_id;
end;
$$;

revoke execute on function
  public.place_order(uuid, uuid, text, public.payment_status, jsonb, text, text, uuid, jsonb, text, boolean, integer)
  from public, anon, authenticated;
grant execute on function
  public.place_order(uuid, uuid, text, public.payment_status, jsonb, text, text, uuid, jsonb, text, boolean, integer)
  to service_role;

-- From the body in 20261130143724_cancellation_policies.sql; new: a branch starts with its template's wait settings
-- and each item's prep_offset_minutes.
create or replace function public.create_store_from_template(
  p_brand_id uuid,
  p_name text,
  p_slug text,
  p_area text default null,
  p_address_line text default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_template_id uuid;
  v_template record;
  v_store uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  v_template_id := public.ensure_brand_template(p_brand_id, p_actor, p_request_id);
  select * into v_template from public.stores where id = v_template_id;

  insert into public.stores (
    brand_id, name, slug, area, address_line, tagline, description, image_url, timezone, prep_time_min_minutes,
    prep_time_max_minutes, max_quantity_per_item, low_stock_threshold, staff_order_list_limit,
    last_order_minutes_before_close, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders, eta_queue_minutes,
    eta_buffer_minutes, eta_max_minutes, status
  )
  values (
    p_brand_id, p_name, p_slug, p_area, p_address_line, v_template.tagline, v_template.description,
    v_template.image_url, v_template.timezone, v_template.prep_time_min_minutes, v_template.prep_time_max_minutes,
    v_template.max_quantity_per_item, v_template.low_stock_threshold, v_template.staff_order_list_limit,
    v_template.last_order_minutes_before_close, v_template.eta_base_minutes, v_template.eta_extra_item_minutes,
    v_template.eta_parallel_orders, v_template.eta_queue_minutes, v_template.eta_buffer_minutes,
    v_template.eta_max_minutes, 'DRAFT'
  )
  returning id into v_store;

  insert into public.menu_items (
    store_id, category, name, description, price_paise, image_url, image_variants, diet, is_available, is_popular,
    sort_order, stock_quantity, template_item_id, prep_offset_minutes
  )
  select v_store, category, name, description, price_paise, image_url, image_variants, diet, is_available, is_popular,
         sort_order, stock_quantity, id, prep_offset_minutes
    from public.menu_items
   where store_id = v_template.id and archived_at is null;

  perform public.copy_template_modifiers(array(select id from public.menu_items where store_id = v_store), false);

  perform public.emit_event(
    'store.created', 'store', v_store, v_store,
    jsonb_build_object('brandId', p_brand_id, 'templateStoreId', v_template.id), p_actor, p_request_id
  );

  -- Through the writer, so the copy is audited and announced like any save; a template with none leaves the default.
  perform public.set_cancellation_policy(v_store, p.template, p.rules, p.summary, p_actor, p_request_id)
     from public.cancellation_policies p
    where p.store_id = v_template.id and p.is_active;
  return v_store;
end;
$$;

-- From the body in 20261123073841_cancel_lock_order_and_event_clock.sql; new: a branch's new copy carries the
-- template item's prep_offset_minutes. An existing copy keeps its own (it is not one of the pushable fields).
create or replace function public.push_template_items(
  p_brand_id uuid,
  p_template_item_ids uuid[],
  p_store_ids uuid[],
  p_fields text[],
  p_actor jsonb default null,
  p_request_id text default null
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_template uuid;
  v_items uuid[] := array(select distinct unnest(p_template_item_ids));
  v_stores uuid[] := array(select distinct unnest(p_store_ids));
  v_fields text[] := array(select distinct unnest(p_fields));
  v_updated uuid[];
  v_inserted uuid[];
  v_modified uuid[];
  v_store record;
begin
  if cardinality(v_items) = 0 or cardinality(v_stores) = 0 or cardinality(v_fields) = 0
     or not v_fields <@ array['name', 'description', 'price', 'category', 'diet', 'photo', 'modifiers'] then
    raise exception using message = 'VALIDATION_ERROR';
  end if;

  select template_store_id into v_template from public.brands where id = p_brand_id;
  -- Refused whole: an item that is not a live item of this brand's template, or a store that is not one of its live
  -- branches (another brand's store, the template, a suspended or archived branch), changes nothing anywhere. The
  -- template items are locked: a second push of the same items waits for this one (so it then sees the copies made
  -- here and makes no duplicate), and so does an edit or archive of them.
  if v_template is null
     or (select count(*) from (
           select id from public.menu_items
            where store_id = v_template and archived_at is null and id = any(v_items)
            order by id
              for update
         ) as locked) <> cardinality(v_items)
     or (select count(*) from public.stores
          where brand_id = p_brand_id and not is_template and status in ('DRAFT', 'ACTIVE')
            and id = any(v_stores)) <> cardinality(v_stores) then
    raise exception using message = 'NOT_FOUND';
  end if;

  -- The branches' menu locks, before any of their rows (see above).
  perform pg_advisory_xact_lock(hashtextextended('store_menu:' || s.id::text, 0))
     from unnest(v_stores) as s (id)
    order by s.id;

  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The copies' rows first, in id order, as place_order and a cancel take them (see update_order_status above).
  perform 1
    from public.menu_items m
   where m.template_item_id = any (v_items) and m.store_id = any (v_stores) and m.archived_at is null
   order by m.id
     for no key update;

  -- Only copies that differ in a chosen field: one that already matches is not written, counted, audited or announced.
  with w as (
    update public.menu_items m
       set name = case when 'name' = any(v_fields) then t.name else m.name end,
           description = case when 'description' = any(v_fields) then t.description else m.description end,
           price_paise = case when 'price' = any(v_fields) then t.price_paise else m.price_paise end,
           category = case when 'category' = any(v_fields) then t.category else m.category end,
           diet = case when 'diet' = any(v_fields) then t.diet else m.diet end,
           image_url = case when 'photo' = any(v_fields) then t.image_url else m.image_url end,
           image_variants = case when 'photo' = any(v_fields) then t.image_variants else m.image_variants end
      from public.menu_items t
     where t.id = m.template_item_id
       and t.id = any(v_items)
       and m.store_id = any(v_stores)
       and m.archived_at is null
       and (
         ('name' = any(v_fields) and m.name is distinct from t.name)
         or ('description' = any(v_fields) and m.description is distinct from t.description)
         or ('price' = any(v_fields) and m.price_paise is distinct from t.price_paise)
         or ('category' = any(v_fields) and m.category is distinct from t.category)
         or ('diet' = any(v_fields) and m.diet is distinct from t.diet)
         or ('photo' = any(v_fields)
             and (m.image_url is distinct from t.image_url or m.image_variants is distinct from t.image_variants))
       )
    returning m.id
  )
  select coalesce(array_agg(id), '{}') into v_updated from w;

  -- A branch without a live copy gets the whole item (a copy of only some fields would be half an item), after its
  -- own items, in the template's order. It starts untracked: the branch counts its own stock.
  with w as (
    insert into public.menu_items (
      store_id, category, name, description, price_paise, image_url, image_variants, diet, is_available, is_popular,
      sort_order, stock_quantity, template_item_id, prep_offset_minutes
    )
    select s.id, t.category, t.name, t.description, t.price_paise, t.image_url, t.image_variants, t.diet,
           t.is_available, t.is_popular,
           coalesce((select max(sort_order) from public.menu_items where store_id = s.id), 0)
             + row_number() over (partition by s.id order by t.sort_order, t.id),
           null, t.id, t.prep_offset_minutes
      from unnest(v_stores) as s (id)
      cross join public.menu_items t
     where t.id = any(v_items)
       and t.archived_at is null
       and not exists (
         select 1 from public.menu_items c
          where c.store_id = s.id and c.template_item_id = t.id and c.archived_at is null
       )
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_inserted from w;

  -- A new copy is a whole item, its modifiers included (announced by its insert), reusing the branch's group copies
  -- as they are. With `modifiers`, every chosen copy's groups are made to match the template's.
  if 'modifiers' = any(v_fields) then
    v_modified := public.copy_template_modifiers(array(
      select id from public.menu_items
       where template_item_id = any(v_items) and store_id = any(v_stores) and archived_at is null
    ), true);
    for v_store in
      select store_id, jsonb_agg(id order by id) as item_ids
        from public.menu_items
       where id = any(v_modified) and not id = any(v_inserted) and not id = any(v_updated)
       group by store_id
    loop
      perform public.emit_event(
        'menu.changed', 'store', v_store.store_id, v_store.store_id, jsonb_build_object('itemIds', v_store.item_ids),
        p_actor, p_request_id
      );
    end loop;
  else
    v_modified := public.copy_template_modifiers(v_inserted, false);
  end if;

  return (select count(*) from (select unnest(v_updated) union select unnest(v_inserted)
                                union select unnest(v_modified)) as changed);
end;
$$;

-- From the body in 20261123073841_cancel_lock_order_and_event_clock.sql; new: the template made from a brand's first
-- store carries its wait settings and each item's prep_offset_minutes.
create or replace function public.ensure_brand_template(
  p_brand_id uuid,
  p_actor jsonb default null,
  p_request_id text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_brand record;
  v_source record;
  v_template uuid;
  v_slug text;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select id, name, slug, description, template_store_id into v_brand
    from public.brands where id = p_brand_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_brand.template_store_id is not null then
    return v_brand.template_store_id;
  end if;

  select * into v_source from public.stores
   where brand_id = p_brand_id and not is_template
   order by created_at, id limit 1;

  -- A store may already hold `<brand>-template` (slugs are free text): then a suffix from the brand id keeps it unique.
  v_slug := left(v_brand.slug, 51) || '-template';
  if exists (select 1 from public.stores where slug = v_slug) then
    v_slug := left(v_brand.slug, 42) || '-template-' || left(md5(p_brand_id::text), 8);
  end if;

  if v_source.id is null then
    -- A brand with no store yet: an empty template on the column defaults.
    insert into public.stores (brand_id, name, slug, tagline, description, status, is_template)
    values (p_brand_id, v_brand.name, v_slug, '', v_brand.description, 'DRAFT', true)
    returning id into v_template;
  else
    insert into public.stores (
      brand_id, name, slug, tagline, description, image_url, timezone, prep_time_min_minutes, prep_time_max_minutes,
      max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close,
      eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders, eta_queue_minutes, eta_buffer_minutes,
      eta_max_minutes, status, is_template
    )
    values (
      p_brand_id, v_brand.name, v_slug, v_source.tagline, v_source.description, v_source.image_url, v_source.timezone,
      v_source.prep_time_min_minutes, v_source.prep_time_max_minutes, v_source.max_quantity_per_item,
      v_source.low_stock_threshold, v_source.staff_order_list_limit, v_source.last_order_minutes_before_close,
      v_source.eta_base_minutes, v_source.eta_extra_item_minutes, v_source.eta_parallel_orders,
      v_source.eta_queue_minutes, v_source.eta_buffer_minutes, v_source.eta_max_minutes, 'DRAFT', true
    )
    returning id into v_template;
  end if;

  if v_source.id is not null then
    -- The branch's rows first, in id order, as place_order and a cancel take them (see update_order_status above).
    perform 1
      from public.menu_items
     where store_id = v_source.id and archived_at is null
     order by id
       for no key update;
    -- One statement: the CTE is materialized, so each source row keeps the one new id it was given.
    with src as (
      select m.*, gen_random_uuid() as new_id from public.menu_items m
       where m.store_id = v_source.id and m.archived_at is null
    ), ins as (
      insert into public.menu_items (
        id, store_id, category, name, description, price_paise, image_url, image_variants, diet, is_available,
        is_popular, sort_order, stock_quantity, prep_offset_minutes
      )
      select new_id, v_template, category, name, description, price_paise, image_url, image_variants, diet, true,
             is_popular, sort_order, null, prep_offset_minutes
        from src
      returning id
    )
    update public.menu_items m set template_item_id = src.new_id from src where m.id = src.id;

  end if;

  update public.brands set template_store_id = v_template where id = p_brand_id;
  perform public.emit_event(
    'store.created', 'store', v_template, v_template,
    jsonb_build_object('brandId', p_brand_id, 'isTemplate', true), p_actor, p_request_id
  );
  return v_template;
end;
$$;
