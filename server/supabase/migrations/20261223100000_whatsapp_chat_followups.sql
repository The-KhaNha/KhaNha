-- P7-B.3b follow-ups (G4 review). A message keeps the time Meta says it was sent, so a webhook Meta delivers late (it
-- retries for days) cannot make the café's 24-hour window look open; and a chat goes back to the bot only after 24
-- hours with no reply the café may have sent, a reply Meta took whose confirmation was lost included.

-- When the customer sent it (Meta's `timestamp`), never later than received_at; null for a message recorded before.
alter table public.whatsapp_events add column sent_at timestamptz;

-- From the body in 20261221150000_whatsapp_chats.sql; new: `p_sent_at`. The old signature is dropped so a named call
-- cannot reach two overloads; the deployed server's call without it still fits (it defaults to null).
drop function public.record_whatsapp_event(text, text, text, text, text, text, text, text);
create function public.record_whatsapp_event(
  p_message_id text,
  p_phone_number_id text,
  p_wa_id text,
  p_sender_phone text,
  p_type text,
  p_body text,
  p_request_id text default null,
  p_sender_name text default null,
  p_sent_at timestamptz default null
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
    message_id, phone_number_id, store_id, wa_id, sender_phone, sender_name, type, body, sent_at
  )
  -- A sender's clock ahead of ours never puts the window past the moment we received it.
  values (
    p_message_id, p_phone_number_id, v_store, p_wa_id, p_sender_phone, p_sender_name, p_type, p_body,
    least(p_sent_at, now())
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

-- From the body in 20261221150000_whatsapp_chats.sql; new: a reply still pending counts as the café's answer. Meta may
-- have taken it (only its definite refusal deletes the row), so the chat is not handed back under the member's feet.
create or replace function public.hand_back_chats(p_now timestamptz default now())
returns integer
language sql
set search_path = ''
as $$
  with released as (
    update public.whatsapp_chats c
       set mode = 'BOT', state = '{}'::jsonb, order_id = null
     where c.mode = 'STAFF'
       and greatest(
             c.handed_over_at,
             c.last_staff_reply_at,
             (select max(m.created_at) from public.whatsapp_messages m
               where m.chat_id = c.id and m.direction = 'OUT')
           ) < p_now - interval '24 hours'
    returning 1
  )
  select count(*)::integer from released;
$$;

revoke execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz),
  public.hand_back_chats(timestamptz)
from public, anon, authenticated;
grant execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz),
  public.hand_back_chats(timestamptz)
to service_role;
