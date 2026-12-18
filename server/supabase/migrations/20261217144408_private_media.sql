-- P7-B.7, PR 07b: private media, and a photo on a complaint. Every stored photo was public (CloudFront serves the
-- bucket's stores/ keys). A complaint's photo is the customer's own: it lives under private/, which neither CloudFront
-- nor the local /media route serves, and only the API hands it out, to the people who may read the complaint.

create type public.media_visibility as enum ('PUBLIC', 'PRIVATE');

alter table public.media_uploads
  add column visibility public.media_visibility not null default 'PUBLIC',
  -- The key decides who can fetch the bytes, so the two can never disagree.
  add constraint media_uploads_visibility_key_check
    check ((visibility = 'PRIVATE') = starts_with(original_key, 'private/')),
  -- A worker older than this migration (a code rollback) would file a private photo under stores/: its result is refused
  -- and the job retried, so the right worker makes it.
  add constraint media_uploads_private_variants_check
    check (visibility = 'PUBLIC' or variants is null
           or not jsonb_path_exists(variants, '$[*] ? (!(@.key starts with "private/"))'));

-- Null once the sweep deletes the photo, 90 days after the complaint closed.
alter table public.complaints
  add column photo_upload_id uuid references public.media_uploads (id) on delete set null;
create unique index complaints_photo_key on public.complaints (photo_upload_id);

-- Puts the customer's own uploaded photo on their complaint, once, while it is unanswered; one that could not be
-- processed may be replaced. The upload's key names the complaint it was started for (private/<complaint id>/...), so
-- it fits no other. The same photo again returns false and changes nothing. Someone else's complaint or upload is
-- NOT_FOUND.
create function public.attach_complaint_photo(
  p_complaint_id uuid,
  p_user_id uuid,
  p_upload_id uuid,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_complaint record;
  v_upload record;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select id, store_id, order_id, status, photo_upload_id into v_complaint
    from public.complaints
   where id = p_complaint_id and user_id = p_user_id
     for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  select status, created_at into v_upload
    from public.media_uploads
   where id = p_upload_id and visibility = 'PRIVATE' and created_by = p_user_id
     and starts_with(original_key, 'private/' || p_complaint_id::text || '/');
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_complaint.photo_upload_id = p_upload_id then
    return false;
  end if;
  if v_complaint.status = 'RESOLVED' then
    raise exception using message = 'INVALID_STATUS_TRANSITION';
  end if;
  if exists (select 1 from public.media_uploads where id = v_complaint.photo_upload_id and status <> 'FAILED') then
    raise exception using message = 'PHOTO_EXISTS';
  end if;
  -- The sweep takes an unattached upload after 24 hours: one that old may be going as this runs.
  if v_upload.status not in ('UPLOADED', 'PROCESSED') or v_upload.created_at < now() - interval '23 hours' then
    raise exception using message = 'UPLOAD_INVALID';
  end if;

  update public.complaints set photo_upload_id = p_upload_id where id = p_complaint_id;
  perform public.emit_event(
    'complaint.photo_added', 'complaint', p_complaint_id, v_complaint.store_id,
    jsonb_build_object('orderId', v_complaint.order_id), p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.attach_complaint_photo(uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.attach_complaint_photo(uuid, uuid, uuid, jsonb, text) to service_role;

-- From 20261204072606_store_photo_kept_by_sweep.sql; a complaint now keeps its photo too, until 90 days after it closed.
-- A private upload never attached goes 24 hours after it was started.
create or replace function public.media_upload_shown(p_upload_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.complaints c
     where c.photo_upload_id = p_upload_id
       and (c.resolved_at is null or c.resolved_at > now() - interval '90 days')
  ) or exists (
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

-- From 20261113174022_media_sweep.sql; an upload that is shown is left out whatever its status. A complaint keeps a photo that
-- FAILED too, and the worker skips what is shown: enough of them would have filled every batch. A processed private upload
-- counts from its start, as attach_complaint_photo does; a public one from its processing, since an item may take it later.
create or replace function public.media_sweep_candidates(p_now timestamptz default now(), p_limit integer default 50)
returns table (upload_id uuid, original_key text, remove_keys text[])
language sql
stable
set search_path = ''
as $$
  with doomed as (
    select u.id, u.original_key, u.variants, u.created_at
      from public.media_uploads u
     where ((u.status in ('PENDING', 'UPLOADED', 'FAILED') and u.created_at < p_now - interval '24 hours')
        or (u.status = 'PROCESSED' and u.visibility = 'PUBLIC' and u.processed_at < p_now - interval '24 hours')
        or (u.status = 'PROCESSED' and u.visibility = 'PRIVATE' and u.created_at < p_now - interval '24 hours'))
       and not public.media_upload_shown(u.id)
     order by u.created_at
     limit p_limit
  )
  select d.id,
         d.original_key,
         coalesce(array(
           select v.key
             from jsonb_to_recordset(coalesce(d.variants, '[]')) as v(key text)
            where v.key is not null
              and not exists (
                select 1
                  from public.media_uploads o, jsonb_to_recordset(coalesce(o.variants, '[]')) as w(key text)
                 where w.key = v.key and o.id not in (select id from doomed)
              )
         ), '{}')
    from doomed d
   order by d.created_at;
$$;
