-- P16 PR 06 (plans/P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md, D11): photos and stickers a customer sends appear in the
-- café's chat. The webhook keeps the picture's Meta id; the turn that records the message (apply_chat_turn) queues
-- `whatsapp.media`, whose job (q_whatsapp) downloads it from Meta at once (the link lasts minutes) and stores it as a
-- private media upload (store_whatsapp_media), which the media worker re-encodes without its metadata, as a
-- complaint's photo. The photo lives as long as its message: purge_whatsapp_messages deletes the message after 90
-- days, media_upload_shown then stops keeping the upload, and the nightly media sweep removes it.

-- The picture of an inbound `image` or `sticker`: Meta's id and type, for the job. Not checked against a list: an
-- unexpected type must not fail the webhook; the worker decides what the bytes really are.
alter table public.whatsapp_events
  add column media_id text check (char_length(media_id) <= 256),
  add column media_mime text check (char_length(media_mime) <= 100);

-- `image` and `sticker`: a picture, its body the caption (or the kind when there is none). `media_status`: PENDING
-- while the job fetches it (`media_id` kept until then), FAILED when it cannot be had, STORED once it is a media
-- upload (whose own status says whether it is processed).
alter table public.whatsapp_messages drop constraint whatsapp_messages_kind_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_kind_check
    check (kind in ('text', 'tap', 'other', 'image', 'sticker')),
  add column media_id text check (char_length(media_id) <= 256),
  add column media_status text check (media_status in ('PENDING', 'FAILED', 'STORED')),
  add column media_upload_id uuid references public.media_uploads (id) on delete set null,
  -- Named apart from media_status's own check, which Postgres names whatsapp_messages_media_status_check.
  add constraint whatsapp_messages_media_kind_check
    check ((kind in ('image', 'sticker')) = (media_status is not null)),
  add constraint whatsapp_messages_media_upload_check
    check (media_upload_id is null or media_status = 'STORED');

create index whatsapp_messages_media_upload_id_idx
  on public.whatsapp_messages (media_upload_id) where media_upload_id is not null;

-- The download job runs beside the inbound one, on the WhatsApp queue (q_media's handler reads uploads only).
insert into public.event_subscriptions (event_type, queue_name) values ('whatsapp.media', 'q_whatsapp');

-- From the body in 20270101120000_whatsapp_history.sql; new: `p_media_id`, `p_media_mime`. The old signature is dropped
-- so a named call cannot reach two overloads; the deployed server's call without them still fits (they default to null).
drop function public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text);
create function public.record_whatsapp_event(
  p_message_id text,
  p_phone_number_id text,
  p_wa_id text,
  p_sender_phone text,
  p_type text,
  p_body text,
  p_request_id text default null,
  p_sender_name text default null,
  p_sent_at timestamptz default null,
  p_title text default null,
  p_media_id text default null,
  p_media_mime text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_store uuid;
  v_id uuid;
begin
  select id into v_store from public.stores where whatsapp_phone_number_id = p_phone_number_id;
  insert into public.whatsapp_events (
    message_id, phone_number_id, store_id, wa_id, sender_phone, sender_name, type, body, sent_at, title, media_id,
    media_mime
  )
  -- A sender's clock ahead of ours never puts the window past the moment we received it.
  values (
    p_message_id, p_phone_number_id, v_store, p_wa_id, p_sender_phone, p_sender_name, p_type, p_body,
    least(p_sent_at, now()), p_title, p_media_id, p_media_mime
  )
  on conflict (message_id) do nothing
  returning id into v_id;
  if v_id is null then
    return 'REPEAT';
  end if;
  if v_store is null then
    return 'UNKNOWN_NUMBER';
  end if;
  perform public.emit_event(
    'whatsapp.received', 'whatsapp_event', v_id, v_store, '{}'::jsonb,
    jsonb_build_object('type', 'WEBHOOK'), p_request_id
  );
  return 'NEW';
end;
$$;

revoke execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text, text, text)
from public, anon, authenticated;
grant execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text, text, text)
to service_role;

-- apply_chat_turn as in 20270101120000_whatsapp_history.sql; new: a transcript line with "mediaId" (a customer's photo
-- or sticker) is saved PENDING with that id, and its download is queued in the same transaction, so a turn that
-- commits always has its job and a STALE one leaves neither.
create or replace function public.apply_chat_turn(
  p_event_id uuid,
  p_chat_id uuid,
  p_version integer,
  p_changes jsonb,
  p_inbox text[] default '{}',
  p_handoff jsonb default null,
  p_transcript jsonb default '[]'
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_handled timestamptz;
  v_store uuid;
  v_chat public.whatsapp_chats;
  v_inbox boolean;
  v_line jsonb;
  v_message uuid;
begin
  select handled_at into v_handled from public.whatsapp_events where id = p_event_id for update;
  if v_handled is not null then
    return 'DONE';
  end if;
  select store_id into v_store from public.whatsapp_chats where id = p_chat_id;
  select whatsapp_inbox_enabled into v_inbox from public.stores where id = v_store for share;
  select * into v_chat from public.whatsapp_chats where id = p_chat_id for update;
  if v_chat.version <> p_version then
    return 'STALE';
  end if;
  if p_changes ->> 'mode' = 'STAFF' and v_chat.mode <> 'STAFF' and not v_inbox then
    return 'INBOX_OFF';
  end if;
  if p_handoff is not null or p_changes ? 'cart' then
    update public.cart_handoffs
       set expires_at = now()
     where chat_id = p_chat_id and read_at is null and expires_at > now();
  end if;
  if p_handoff is not null and jsonb_array_length(v_chat.cart) > 0 then
    insert into public.cart_handoffs (token_hash, store_id, chat_id, sender_phone, items, expires_at)
    values (
      p_handoff ->> 'tokenHash',
      v_chat.store_id,
      p_chat_id,
      nullif(p_handoff ->> 'senderPhone', ''),
      v_chat.cart,
      now() + make_interval(secs => (p_handoff ->> 'ttlSeconds')::integer)
    );
  end if;
  update public.whatsapp_chats
     set mode = coalesce(p_changes ->> 'mode', mode),
         state = case when p_changes ? 'state' then p_changes -> 'state' else state end,
         cart = case when p_changes ? 'cart' then p_changes -> 'cart' else cart end,
         order_id = case when p_changes ? 'order_id' then (p_changes ->> 'order_id')::uuid else order_id end,
         handed_over_at = case when p_changes ? 'handed_over_at'
                               then (p_changes ->> 'handed_over_at')::timestamptz else handed_over_at end,
         last_staff_reply_at = case when p_changes ? 'last_staff_reply_at'
                                    then (p_changes ->> 'last_staff_reply_at')::timestamptz else last_staff_reply_at end
   where id = p_chat_id;
  insert into public.whatsapp_messages (chat_id, store_id, direction, body, created_at)
  select p_chat_id, v_chat.store_id, 'IN', body, clock_timestamp()
    from unnest(p_inbox) with ordinality as t(body, n)
   order by n;
  for v_line in select m from jsonb_array_elements(p_transcript) with ordinality as t(m, n) order by n loop
    insert into public.whatsapp_messages (
      chat_id, store_id, direction, body, kind, from_bot, media_id, media_status, created_at
    )
    values (
      p_chat_id, v_chat.store_id, v_line ->> 'direction', v_line ->> 'body', coalesce(v_line ->> 'kind', 'text'),
      coalesce((v_line ->> 'fromBot')::boolean, false), v_line ->> 'mediaId',
      case when v_line ? 'mediaId' then 'PENDING' end, clock_timestamp()
    )
    returning id into v_message;
    if v_line ? 'mediaId' then
      perform public.emit_event(
        'whatsapp.media', 'whatsapp_message', v_message, v_chat.store_id, '{}'::jsonb,
        jsonb_build_object('type', 'WEBHOOK'), null
      );
    end if;
  end loop;
  update public.whatsapp_events set handled_at = now() where id = p_event_id;
  return 'APPLIED';
end;
$$;

-- A fetched picture's PENDING private upload (made by the worker before the bytes) becomes UPLOADED and the message's,
-- and the media worker is told (media.uploaded)
-- to re-encode it. Once: a message no longer PENDING (a retried job after it committed) is false and nothing changes.
-- The key must be the store's private upload key, so the media worker and the sweep find it where they look.
create function public.store_whatsapp_media(
  p_message_id uuid,
  p_upload_id uuid,
  p_original_key text,
  p_content_type text,
  p_byte_size integer,
  p_request_id text default null,
  p_actor jsonb default jsonb_build_object('type', 'SYSTEM')
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_message public.whatsapp_messages;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  select * into v_message from public.whatsapp_messages where id = p_message_id for update;
  if not found or v_message.media_status is distinct from 'PENDING' then
    return false;
  end if;
  if p_original_key not like 'private/' || v_message.store_id || '/uploads/%' then
    raise exception using message = 'BAD_KEY';
  end if;
  -- The worker made the upload PENDING before writing the bytes, so a crash in between leaves a row the sweep removes.
  update public.media_uploads
     set status = 'UPLOADED', content_type = p_content_type, byte_size = p_byte_size
   where id = p_upload_id and status = 'PENDING' and visibility = 'PRIVATE'
     and store_id = v_message.store_id and original_key = p_original_key;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  update public.whatsapp_messages
     set media_upload_id = p_upload_id, media_status = 'STORED', media_id = null
   where id = p_message_id;
  perform public.emit_event(
    'media.uploaded', 'media_upload', p_upload_id, v_message.store_id, '{}'::jsonb, p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.store_whatsapp_media(uuid, uuid, text, text, integer, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.store_whatsapp_media(uuid, uuid, text, text, integer, text, jsonb) to service_role;

-- media_upload_shown as in 20261221120000_announcements.sql; new: a chat message's photo.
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
    -- A customer's photo in a chat (P16 PR 06): kept while its message is; purge_whatsapp_messages lets it go. Outside
    -- the variants join, which an upload not yet processed (no variants) would never match.
    select 1 from public.whatsapp_messages w where w.media_upload_id = p_upload_id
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
