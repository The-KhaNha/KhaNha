-- P7-B.3c, PR 25: an order in the chat. The bot reads the menu the website serves (no Meta catalogue) and keeps the
-- chat's cart: items and quantities only, never a price (the website prices it at "Review and pay", PR 26).

alter table public.whatsapp_chats
  -- [{ "itemId": uuid, "quantity": int }], at most max_lines_per_order lines (domain/whatsappBot.ts keeps the bound).
  add column cart jsonb not null default '[]'::jsonb
    check (jsonb_typeof(cart) = 'array' and jsonb_array_length(cart) <= 100);

-- Off: PR 26 turns it on with the handoff that lets "Review and pay" carry the cart to the website.
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'whatsapp_ordering',
  'Ordering inside the WhatsApp chat by list messages, paid on the website (P7-B.3c).',
  false,
  true
);

-- One bot turn on one inbound message, in one transaction: the chat's new state (only over the version the turn read),
-- the messages it hands to the inbox, and the message marked handled. 'APPLIED'; 'DONE' when the message was already
-- handled (a redelivered job: nothing again, no reply); 'STALE' when another write changed the chat since it was read;
-- 'INBOX_OFF' when the turn hands the chat to an inbox the café has switched off. A failure rolls back all of it, so
-- the job's retry runs the whole turn again. Locks: the message, the store (shared, the order a settings save takes
-- the store then its chats in), then the chat. `p_changes` holds only the columns the turn changed.
create function public.apply_chat_turn(
  p_event_id uuid,
  p_chat_id uuid,
  p_version integer,
  p_changes jsonb,
  p_inbox text[] default '{}'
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
  insert into public.whatsapp_messages (chat_id, store_id, direction, body)
  select p_chat_id, v_chat.store_id, 'IN', body from unnest(p_inbox) as body;
  update public.whatsapp_events set handled_at = now() where id = p_event_id;
  return 'APPLIED';
end;
$$;

revoke execute on function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[]) to service_role;
