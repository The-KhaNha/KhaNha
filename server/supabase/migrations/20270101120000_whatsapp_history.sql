-- P16 PR 04 (plans/P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md, D8 and D10): the café's chat page reads every chat's whole
-- conversation, not only what the inbox needed. From now on a chat keeps every message: the customer's texts, the
-- choices they tapped (as the label they saw) and what else they sent (as a label until photos arrive, PR 06), and the
-- bot's replies beside the staff's. Still purged after 90 days (purge_whatsapp_messages).

-- The label of a tapped button or list row (Meta's `title`), shown in the history; the id stays the body.
alter table public.whatsapp_events add column title text check (char_length(title) <= 100);

-- `tap`: a choice the customer tapped (its label); `other`: a message kind shown as a label, its body the WhatsApp
-- type (`image`, `audio`, …) the client names in the staff's language.
alter table public.whatsapp_messages
  add column kind text not null default 'text' check (kind in ('text', 'tap', 'other')),
  add column from_bot boolean not null default false;

-- The page lists every chat by the customer's latest message, without the mode the inbox index leads with.
create index whatsapp_chats_recent_idx on public.whatsapp_chats (store_id, last_inbound_at desc, id desc);

-- From the body in 20261223100000_whatsapp_chat_followups.sql; new: `p_title`. The old signature is dropped so a named
-- call cannot reach two overloads; the deployed server's call without it still fits (it defaults to null).
drop function public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz);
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
  p_title text default null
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
    message_id, phone_number_id, store_id, wa_id, sender_phone, sender_name, type, body, sent_at, title
  )
  -- A sender's clock ahead of ours never puts the window past the moment we received it.
  values (
    p_message_id, p_phone_number_id, v_store, p_wa_id, p_sender_phone, p_sender_name, p_type, p_body,
    least(p_sent_at, now()), p_title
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
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text)
from public, anon, authenticated;
grant execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text)
to service_role;

-- apply_chat_turn as in 20261225120000_cart_handoffs.sql, with `p_transcript`: the turn's messages the inbox does not
-- already take (`p_inbox`), in order, each { "direction": "IN" | "OUT", "body", "kind", "fromBot" }. Saved in the
-- turn's transaction, so a STALE turn leaves none behind and a retried one none twice (the event is handled once).
-- Each row takes the clock's time, not the transaction's, so the thread keeps the turn's order.
drop function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[], jsonb);
create function public.apply_chat_turn(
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
  insert into public.whatsapp_messages (chat_id, store_id, direction, body, kind, from_bot, created_at)
  select p_chat_id, v_chat.store_id, m ->> 'direction', m ->> 'body', coalesce(m ->> 'kind', 'text'),
         coalesce((m ->> 'fromBot')::boolean, false), clock_timestamp()
    from jsonb_array_elements(p_transcript) with ordinality as t(m, n)
   order by n;
  update public.whatsapp_events set handled_at = now() where id = p_event_id;
  return 'APPLIED';
end;
$$;

revoke execute on function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[], jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[], jsonb, jsonb) to service_role;

-- The chat page's list: a store's chats, the customer's latest message first, each with the start of its newest
-- message for the preview, one page at a time (keyset on last_inbound_at, id); `p_mode` narrows it (the first page
-- adds every chat the staff have, so none falls past the page). Never the customer's number.
create function public.list_store_chats(
  p_store_id uuid,
  p_before_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 100,
  p_mode text default null
)
returns table (
  id uuid,
  customer_name text,
  order_id uuid,
  mode text,
  last_inbound_at timestamptz,
  handed_over_at timestamptz,
  last_body text,
  last_at timestamptz,
  last_direction text,
  last_from_bot boolean,
  last_kind text
)
language sql
stable
set search_path = ''
as $$
  select c.id, c.customer_name, c.order_id, c.mode, c.last_inbound_at, c.handed_over_at,
         left(m.body, 120), m.created_at, m.direction, m.from_bot, m.kind
    from public.whatsapp_chats c
    left join lateral (
      select w.body, w.created_at, w.direction, w.from_bot, w.kind
        from public.whatsapp_messages w
       where w.chat_id = c.id
       order by w.created_at desc
       limit 1
    ) m on true
   where c.store_id = p_store_id
     and (p_mode is null or c.mode = p_mode)
     and (p_before_at is null or (c.last_inbound_at, c.id) < (p_before_at, p_before_id))
   order by c.last_inbound_at desc, c.id desc
   limit least(greatest(coalesce(p_limit, 100), 1), 100);
$$;

revoke execute on function public.list_store_chats(uuid, timestamptz, uuid, integer, text)
  from public, anon, authenticated;
grant execute on function public.list_store_chats(uuid, timestamptz, uuid, integer, text) to service_role;
