-- Announcements (P7-B.4, P7-B PR 15): the slides a café posts on its banner (today's special, a holiday special, an
-- announcement, a promotion), and the platform's notices on the store list (store_id null, admins only). The API is
-- the only writer (service_role); each write carries x-actor and x-request-id for the audit trigger.

alter table public.site_settings
  add column max_active_announcements integer not null default 3
    check (max_active_announcements between 1 and 10),
  add column max_banner_slides integer not null default 5 check (max_banner_slides between 1 and 8);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  -- Null: a platform notice, posted by an admin and shown on the store list.
  store_id uuid references public.stores (id) on delete cascade,
  kind text not null check (kind in ('SPECIAL', 'HOLIDAY', 'ANNOUNCEMENT', 'PROMOTION')),
  title text not null check (char_length(title) between 1 and 60),
  body text check (char_length(body) <= 200),
  -- The widest variant from the media pipeline (P3.3), like a store's photo; the client derives the narrower one.
  image_url text,
  -- "Order now" opens this item; the API takes only the store's own.
  menu_item_id uuid references public.menu_items (id) on delete set null,
  position smallint not null default 0,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ends_at is null or ends_at > starts_at)
);
create index announcements_store_idx on public.announcements (store_id, position) where deleted_at is null;

alter table public.announcements enable row level security;
revoke all on table public.announcements from public, anon, authenticated;
grant select, insert, update, delete on table public.announcements to service_role;

create trigger announcements_audit
  after insert or update on public.announcements
  for each row execute function public.audit_row_change(
    'announcement.changed', 'kind', 'title', 'body', 'image_url', 'menu_item_id', 'position', 'starts_at', 'ends_at',
    'deleted_at'
  );

-- At most max_active_announcements not yet ended per store (and for the platform): a scheduled one counts, so the
-- banner can never hold more than that many posted slides at once. Checked only when a row becomes live, so lowering
-- the setting never blocks editing the ones already up. The lock makes two concurrent posts count each other.
create function public.announcements_enforce_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_max integer;
  v_live integer;
begin
  -- clock_timestamp(), not now(): a write that waited on the row lock must judge "live" by the clock at the check,
  -- not by its start. A renewal that extends the end goes through the lock and the count like a new post.
  if new.deleted_at is not null or (new.ends_at is not null and new.ends_at <= clock_timestamp()) then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.deleted_at is null
     and (old.ends_at is null or (old.ends_at > clock_timestamp() and new.ends_at is not null and new.ends_at <= old.ends_at)) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('announcements:' || coalesce(new.store_id::text, 'platform'), 0));
  select max_active_announcements into v_max from public.site_settings;
  select count(*) into v_live
    from public.announcements a
   where a.store_id is not distinct from new.store_id
     and a.id <> new.id
     and a.deleted_at is null
     and (a.ends_at is null or a.ends_at > clock_timestamp());
  if v_live >= v_max then
    raise exception using message = 'ANNOUNCEMENT_LIMIT_REACHED', detail = json_build_object('max', v_max)::text;
  end if;
  return new;
end;
$$;
revoke execute on function public.announcements_enforce_limit() from public, anon, authenticated, service_role;

create trigger announcements_enforce_limit
  before insert or update on public.announcements
  for each row execute function public.announcements_enforce_limit();

-- From the body in 20261217144408_private_media.sql; new: an announcement's photo is kept by the nightly sweep.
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
                        where s.image_url = '/media/' || v.key)
            or exists (select 1 from public.announcements a
                        where a.deleted_at is null and a.image_url = '/media/' || v.key))
  );
$$;

-- Server-only: the API leaves `banner` out of the menu and the store list while it is off; the client reads nothing.
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'announcements',
  'Store banner: posted and automatic slides on each store''s menu, and platform notices on the store list (P7-B.4).',
  false,
  false
);
