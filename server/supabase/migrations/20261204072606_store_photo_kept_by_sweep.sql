-- A store's photo (PATCH /stores/:id/profile with imageUploadId) is a processed upload like a menu item's. The nightly
-- sweep keeps an upload only while something shows it, and until now only menu items and order lines counted: a store
-- photo would have been deleted a day after it was set. media_upload_shown, from 20261113174022_media_sweep.sql, now
-- counts stores.image_url too (a branch opened from the template copies it, so both are found).
create or replace function public.media_upload_shown(p_upload_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.media_uploads u, jsonb_to_recordset(coalesce(u.variants, '[]')) as v(key text)
     where u.id = p_upload_id
       and v.key is not null
       and (exists (select 1 from public.menu_items m
                     where m.image_url = '/media/' || v.key
                        or m.image_variants @> jsonb_build_array(jsonb_build_object('key', v.key)))
            or exists (select 1 from public.order_items o
                        where o.image_url like '/media/%' and o.image_url = '/media/' || v.key)
            or exists (select 1 from public.stores s
                        where s.image_url = '/media/' || v.key))
  );
$$;
