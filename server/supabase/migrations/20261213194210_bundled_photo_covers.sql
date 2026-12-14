-- P3.3 PR 12b: store covers move to the media store with the menu photos, so the bundled files can leave the client.
-- bundled_photo_refs, bundled_photo_row_count and move_bundled_photo (latest bodies: 20261113183803 and
-- 20261123073841) now also cover stores.image_url. A cover keeps only its widest variant, as an uploaded cover does
-- (stores have no image_variants column).

-- The result gains store_rows, so the function is dropped and made again (create or replace cannot change it).
drop function public.bundled_photo_refs();

create function public.bundled_photo_refs()
returns table (store_id uuid, image_url text, menu_rows bigint, order_rows bigint, store_rows bigint)
language sql
stable
set search_path = ''
as $$
  with refs as (
    select m.store_id, m.image_url, 1 as menu_row, 0 as order_row, 0 as store_row
      from public.menu_items m
     where m.image_url like '/images/%'
    union all
    select o.store_id, i.image_url, 0, 1, 0
      from public.order_items i
      join public.orders o on o.id = i.order_id
     where i.image_url like '/images/%'
    union all
    select s.id, s.image_url, 0, 0, 1
      from public.stores s
     where s.image_url like '/images/%'
  )
  select r.store_id, r.image_url, sum(r.menu_row)::bigint, sum(r.order_row)::bigint, sum(r.store_row)::bigint
    from refs r
   group by r.store_id, r.image_url
   order by r.store_id, r.image_url;
$$;

create or replace function public.bundled_photo_row_count()
returns bigint
language sql
stable
set search_path = ''
as $$
  select (select count(*) from public.menu_items where image_url like '/images/%')
       + (select count(*) from public.order_items where image_url like '/images/%')
       + (select count(*) from public.stores where image_url like '/images/%');
$$;

create or replace function public.move_bundled_photo(
  p_store_id uuid,
  p_from text,
  p_to text,
  p_variants jsonb,
  p_actor jsonb default null,
  p_request_id text default null
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_cover integer;
  v_items integer;
  v_lines integer;
begin
  -- Null-safe: a null in any of these must raise, not slip past the check and write nulls.
  if p_store_id is null or p_from is null or p_to is null
     or p_from not like '/images/%' or p_to not like '/media/%'
     or jsonb_typeof(p_variants) is distinct from 'array' then
    raise exception using message = 'VALIDATION_ERROR';
  end if;
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The store row first, then its menu items in id order: the order place_order takes them in.
  update public.stores
     set image_url = p_to
   where id = p_store_id and image_url = p_from;
  get diagnostics v_cover = row_count;

  perform 1
    from public.menu_items
   where store_id = p_store_id and image_url = p_from
   order by id
     for no key update;

  update public.menu_items
     set image_url = p_to, image_variants = p_variants
   where store_id = p_store_id and image_url = p_from;
  get diagnostics v_items = row_count;

  update public.order_items i
     set image_url = p_to
    from public.orders o
   where o.id = i.order_id and o.store_id = p_store_id and i.image_url = p_from;
  get diagnostics v_lines = row_count;

  return v_cover + v_items + v_lines;
end;
$$;

revoke execute on function public.bundled_photo_refs() from public, anon, authenticated;
grant execute on function public.bundled_photo_refs() to service_role;
revoke execute on function public.bundled_photo_row_count() from public, anon, authenticated;
grant execute on function public.bundled_photo_row_count() to service_role;
revoke execute on function public.move_bundled_photo(uuid, text, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.move_bundled_photo(uuid, text, text, jsonb, jsonb, text) to service_role;
