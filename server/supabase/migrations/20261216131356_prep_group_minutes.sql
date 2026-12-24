-- P7-B.8: orders placed within this many minutes of each other are lined up so alike dishes are cooked together
-- (server/src/domain/prepOrder.ts). 0 keeps the board strictly oldest first.
alter table public.stores
  add column prep_group_minutes integer not null default 5
    constraint stores_prep_group_minutes_check check (prep_group_minutes between 0 and 30);

-- From 20261113085219_adjust_stock.sql; new: prep_group_minutes.
drop trigger stores_settings_audit on public.stores;
create trigger stores_settings_audit
  after update of max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close,
    staff_can_edit_stock, prep_group_minutes
  on public.stores
  for each row execute function public.audit_row_change(
    'store_settings.changed', 'max_quantity_per_item', 'low_stock_threshold', 'staff_order_list_limit',
    'last_order_minutes_before_close', 'staff_can_edit_stock', 'prep_group_minutes'
  );

-- From the body in 20261202122713_eta_settings.sql; new: the template carries prep_group_minutes.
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
      eta_max_minutes, prep_group_minutes, status, is_template
    )
    values (
      p_brand_id, v_brand.name, v_slug, v_source.tagline, v_source.description, v_source.image_url, v_source.timezone,
      v_source.prep_time_min_minutes, v_source.prep_time_max_minutes, v_source.max_quantity_per_item,
      v_source.low_stock_threshold, v_source.staff_order_list_limit, v_source.last_order_minutes_before_close,
      v_source.eta_base_minutes, v_source.eta_extra_item_minutes, v_source.eta_parallel_orders,
      v_source.eta_queue_minutes, v_source.eta_buffer_minutes, v_source.eta_max_minutes, v_source.prep_group_minutes,
      'DRAFT', true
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

-- From the body in 20261202122713_eta_settings.sql; new: a branch starts with its template's prep_group_minutes.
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
    eta_buffer_minutes, eta_max_minutes, prep_group_minutes, status
  )
  values (
    p_brand_id, p_name, p_slug, p_area, p_address_line, v_template.tagline, v_template.description,
    v_template.image_url, v_template.timezone, v_template.prep_time_min_minutes, v_template.prep_time_max_minutes,
    v_template.max_quantity_per_item, v_template.low_stock_threshold, v_template.staff_order_list_limit,
    v_template.last_order_minutes_before_close, v_template.eta_base_minutes, v_template.eta_extra_item_minutes,
    v_template.eta_parallel_orders, v_template.eta_queue_minutes, v_template.eta_buffer_minutes,
    v_template.eta_max_minutes, v_template.prep_group_minutes, 'DRAFT'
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
