-- P12 PR 01 (plans/P12_DISCOVERY.md): what the home page needs to search and rank stores on the device. A store's
-- cuisine tags and its location are part of its profile (store.profile); the ranking's settings are site-wide. The
-- audit and store.changed triggers below are extended to them, so a moved café says who moved it.

-- Tag ids from STORE_TAGS (server/src/domain/discovery.ts); the API checks membership, the database the count.
alter table public.stores
  add column tags text[] not null default '{}'
    constraint stores_tags_count check (cardinality(tags) <= 3),
  -- Five decimals (about a metre); the public list shows four.
  add column latitude numeric(8, 5)
    constraint stores_latitude_range check (latitude between -90 and 90),
  add column longitude numeric(8, 5)
    constraint stores_longitude_range check (longitude between -180 and 180),
  add constraint stores_location_pair check ((latitude is null) = (longitude is null));

-- stores_audit as in 20261226160000_store_suspension.sql, with the three new columns.
drop trigger stores_audit on public.stores;
create trigger stores_audit
  after update of name, slug, status, is_open, area, address_line, contact_phone, timezone, accepting_orders,
    paused_until, pause_reason, tagline, description, image_url, status_reason, tags, latitude, longitude
  on public.stores
  for each row execute function public.audit_row_change(
    'store.changed', 'name', 'slug', 'status', 'is_open', 'area', 'address_line', 'contact_phone', 'timezone',
    'accepting_orders', 'paused_until', 'pause_reason', 'tagline', 'description', 'image_url', 'status_reason',
    'tags', 'latitude', 'longitude'
  );

-- stores_emit_changed as in 20261112173552_store_publish.sql, with the three new fields (names only, never values).
create or replace function public.stores_emit_changed()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_headers jsonb := nullif(current_setting('request.headers', true), '')::jsonb;
  v_actor jsonb := coalesce(nullif(current_setting('app.actor', true), '')::jsonb, (v_headers ->> 'x-actor')::jsonb);
  v_request_id text := coalesce(nullif(current_setting('app.request_id', true), ''), v_headers ->> 'x-request-id');
  v_fields jsonb;
begin
  select jsonb_agg(n.key order by n.key) into v_fields
    from jsonb_each(to_jsonb(new)) n
   where n.key in ('name', 'tagline', 'description', 'area', 'address_line', 'contact_phone', 'status', 'tags',
                   'latitude', 'longitude')
     and n.value is distinct from to_jsonb(old) -> n.key;
  if v_fields is not null then
    perform public.emit_event(
      'store.changed', 'store', new.id, new.id, jsonb_build_object('fields', v_fields, 'status', new.status),
      v_actor, v_request_id
    );
  end if;
  return null;
end;
$$;

drop trigger stores_changed on public.stores;
create trigger stores_changed
  after update of name, tagline, description, area, address_line, contact_phone, status, tags, latitude, longitude
  on public.stores
  for each row execute function public.stores_emit_changed();

-- The weights are percent, held to a sum of 100, so the admin cannot save a ranking that does not add up.
alter table public.site_settings
  add column discovery_radius_km integer not null default 5
    check (discovery_radius_km between 1 and 50),
  add column store_rank_weight_distance integer not null default 50
    check (store_rank_weight_distance between 0 and 100),
  add column store_rank_weight_rating integer not null default 30
    check (store_rank_weight_rating between 0 and 100),
  add column store_rank_weight_popularity integer not null default 20
    check (store_rank_weight_popularity between 0 and 100),
  add constraint site_settings_store_rank_weights_sum
    check (store_rank_weight_distance + store_rank_weight_rating + store_rank_weight_popularity = 100);

-- Collected orders per store since a date, summed here: 200 stores × 7 days is past the Data API's row cap. The store
-- list buckets the counts (domain/discovery.ts popularityBuckets); a count never leaves the server.
create function public.store_collected_counts(p_store_ids uuid[], p_since date)
returns table (store_id uuid, collected bigint)
language sql
stable
set search_path = ''
as $$
  select d.store_id, sum(d.orders_collected)::bigint
    from public.analytics_store_daily d
   where d.store_id = any (p_store_ids)
     and d.business_date >= p_since
   group by d.store_id;
$$;

revoke execute on function public.store_collected_counts(uuid[], date) from public, anon, authenticated;
grant execute on function public.store_collected_counts(uuid[], date) to service_role;

-- Off until the pilot's cafés have their tags and locations (plans/P12_DISCOVERY.md "User steps").
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'discovery',
  'Search, My restaurants and "Near you" on the home page.',
  false,
  true
);
