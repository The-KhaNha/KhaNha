-- P7-B.3b, PRs 22–24: the bot and "Message the café". A chat is one customer at one café, (store_id, wa_id): the bot
-- answers it (BOT) until the customer asks for a person and the café's inbox takes it (STAFF). Messages are kept only
-- for the inbox, scoped to the store, for 90 days. A café may also give its own WhatsApp number (one a person answers
-- on a phone), which the bot links to. The sender's text, number and name are a person's: never logged, never in an
-- event's payload.

alter table public.stores
  -- A number the café itself answers, digits with the country code (the wa.me link); null: none.
  add column support_whatsapp_number text
    constraint stores_support_whatsapp_number_format check (support_whatsapp_number ~ '^[0-9]{10,15}$'),
  -- "Message here" hands a chat to the staff inbox on /staff (settings.edit); off keeps only the café's own number.
  add column whatsapp_inbox_enabled boolean not null default true;

-- Its own action beside store.changed and store_whatsapp.changed, so neither existing trigger is re-created.
create trigger stores_chat_audit
  after update of support_whatsapp_number, whatsapp_inbox_enabled on public.stores
  for each row execute function public.audit_row_change(
    'store_chat.changed', 'support_whatsapp_number', 'whatsapp_inbox_enabled'
  );

-- The name WhatsApp shows for the sender (Meta's contacts[].profile.name): what the inbox calls a chat, never the number.
alter table public.whatsapp_events
  add column sender_name text check (char_length(sender_name) <= 100);

create table public.whatsapp_chats (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  wa_id text not null check (char_length(wa_id) <= 160),
  customer_name text check (char_length(customer_name) <= 100),
  mode text not null default 'BOT' check (mode in ('BOT', 'STAFF')),
  -- What the bot waits for next (domain/whatsappBot.ts BotState); {} is nothing.
  state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(state) = 'object' and pg_column_size(state) <= 1024),
  -- The order a "Report a problem" handed over with. No foreign key: reset_demo_orders truncates orders.
  order_id uuid,
  -- The 24 hours in which the café may write (Meta's customer service window) run from here.
  last_inbound_at timestamptz not null default now(),
  handed_over_at timestamptz,
  last_staff_reply_at timestamptz,
  created_at timestamptz not null default now(),
  -- Bumped by every update (whatsapp_chats_bump_version): the worker's turn reads the chat, answers, and writes back
  -- only if no one else (another turn, a release, the hand-back) wrote in between, else it reads again.
  version integer not null default 0,
  unique (store_id, wa_id)
);
create index whatsapp_chats_inbox_idx on public.whatsapp_chats (store_id, mode, last_inbound_at desc);

create function public.whatsapp_chats_bump_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := old.version + 1;
  -- Messages are handled out of order (concurrent jobs, a redelivery): an older one never moves the window back.
  new.last_inbound_at := greatest(old.last_inbound_at, new.last_inbound_at);
  return new;
end;
$$;
revoke execute on function public.whatsapp_chats_bump_version() from public, anon, authenticated;

create trigger whatsapp_chats_bump_version
  before update on public.whatsapp_chats
  for each row execute function public.whatsapp_chats_bump_version();

create table public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.whatsapp_chats (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  direction text not null check (direction in ('IN', 'OUT')),
  body text not null check (char_length(body) between 1 and 4096),
  -- The member who replied (OUT); null for the customer's own.
  sent_by uuid references public.profiles (id) on delete set null,
  -- A reply's key from the client, one per draft (OUT): a retry with it finishes the reply instead of sending again.
  client_key uuid,
  -- A reply saved before it is sent (OUT): true until confirm_chat_reply records Meta's answer. One left pending (a
  -- timeout, a lost answer) may have reached the customer: its key is never sent again, and the inbox shows it.
  pending boolean not null default false,
  created_at timestamptz not null default now(),
  unique (chat_id, client_key)
);
create index whatsapp_messages_chat_idx on public.whatsapp_messages (chat_id, created_at);
create index whatsapp_messages_created_idx on public.whatsapp_messages (created_at);

alter table public.whatsapp_chats enable row level security;
alter table public.whatsapp_messages enable row level security;
revoke all on table public.whatsapp_chats, public.whatsapp_messages from anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_chats, public.whatsapp_messages to service_role;

-- From the body in 20261219130000_whatsapp_numbers.sql; new: `p_sender_name`. The old signature is dropped so a named
-- call cannot reach two overloads.
drop function public.record_whatsapp_event(text, text, text, text, text, text, text);
create function public.record_whatsapp_event(
  p_message_id text,
  p_phone_number_id text,
  p_wa_id text,
  p_sender_phone text,
  p_type text,
  p_body text,
  p_request_id text default null,
  p_sender_name text default null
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
  insert into public.whatsapp_events (message_id, phone_number_id, store_id, wa_id, sender_phone, sender_name, type, body)
  values (p_message_id, p_phone_number_id, v_store, p_wa_id, p_sender_phone, p_sender_name, p_type, p_body)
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

-- Hands back to the bot every chat the café has left 24 hours without a reply since it was handed over or last
-- answered. Returns how many.
create function public.hand_back_chats(p_now timestamptz default now())
returns integer
language sql
set search_path = ''
as $$
  with released as (
    update public.whatsapp_chats
       set mode = 'BOT', state = '{}'::jsonb, order_id = null
     where mode = 'STAFF'
       and greatest(handed_over_at, coalesce(last_staff_reply_at, handed_over_at)) < p_now - interval '24 hours'
    returning 1
  )
  select count(*)::integer from released;
$$;

create function public.purge_whatsapp_messages(p_now timestamptz default now(), p_keep interval default '90 days')
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from public.whatsapp_messages where created_at < p_now - p_keep returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text),
  public.hand_back_chats(timestamptz),
  public.purge_whatsapp_messages(timestamptz, interval)
from public, anon, authenticated;
grant execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text),
  public.hand_back_chats(timestamptz),
  public.purge_whatsapp_messages(timestamptz, interval)
to service_role;

-- Records a sent reply: no longer pending, and the chat's last staff reply, in one transaction. Idempotent.
create function public.confirm_chat_reply(p_message_id uuid, p_at timestamptz default now())
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_chat uuid;
begin
  update public.whatsapp_messages set pending = false
   where id = p_message_id and pending
  returning chat_id into v_chat;
  if v_chat is not null then
    update public.whatsapp_chats
       set last_staff_reply_at = greatest(coalesce(last_staff_reply_at, p_at), p_at)
     where id = v_chat;
  end if;
end;
$$;

-- An inbox switched off is read by no one: its chats go back to the bot, as "Hand back to the bot" does, in the
-- transaction that switches it off (a failed release leaves the inbox on).
create function public.release_chats_on_inbox_off()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.whatsapp_chats
     set mode = 'BOT', state = '{}'::jsonb, order_id = null
   where store_id = new.id and mode = 'STAFF';
  return null;
end;
$$;

create trigger stores_inbox_off
  after update of whatsapp_inbox_enabled on public.stores
  for each row when (old.whatsapp_inbox_enabled and not new.whatsapp_inbox_enabled)
  execute function public.release_chats_on_inbox_off();

revoke execute on function public.release_chats_on_inbox_off() from public, anon, authenticated;
revoke execute on function public.confirm_chat_reply(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.confirm_chat_reply(uuid, timestamptz) to service_role;

-- A job of its own, as escalate-complaints is: 24 hours needs no minute's precision, and run_order_deadlines holds the
-- menu's stock locks.
select cron.schedule('hand-back-chats', '*/10 * * * *', $$select public.hand_back_chats()$$);
-- 21:42 UTC is 03:12 IST, after the other WhatsApp purges.
select cron.schedule('purge-whatsapp-messages', '42 21 * * *', $$select public.purge_whatsapp_messages()$$);

-- On (D25): this PR finishes the chat (the bot, the inbox and its tab on /staff). It still answers nothing until a
-- café's number is LIVE.
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'whatsapp_chat',
  'The WhatsApp bot on each café''s number, and "Message the café" into the staff inbox (P7-B.3b).',
  true,
  true
);
