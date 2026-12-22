-- P7-B.3a, PR 19: WhatsApp on Meta's Cloud API (ADR-013). Every café's number sits in the platform's business
-- account; an admin records the one Meta approved for a store and sets it LIVE. Inbound messages land once in
-- whatsapp_events (Meta retries for up to 7 days, so a message id is its own idempotency key) and are queued on
-- q_whatsapp for the worker.

alter table public.stores
  -- Meta's id for the number: what a send is addressed from and what a webhook names as the number written to.
  add column whatsapp_phone_number_id text unique
    constraint stores_whatsapp_phone_number_id_format check (whatsapp_phone_number_id ~ '^[0-9]{1,32}$'),
  -- The number as a customer dials it, digits only with its country code: the wa.me link.
  add column whatsapp_number text
    constraint stores_whatsapp_number_format check (whatsapp_number ~ '^[0-9]{10,15}$'),
  add column whatsapp_status text not null default 'OFF'
    constraint stores_whatsapp_status_check check (whatsapp_status in ('OFF', 'PENDING', 'LIVE')),
  add constraint stores_whatsapp_live_check
    check (whatsapp_status <> 'LIVE' or (whatsapp_phone_number_id is not null and whatsapp_number is not null));

-- Its own action, apart from store.changed: only an admin sets these (PATCH /api/admin/stores/:storeId/whatsapp).
create trigger stores_whatsapp_audit
  after update of whatsapp_phone_number_id, whatsapp_number, whatsapp_status on public.stores
  for each row execute function public.audit_row_change(
    'store_whatsapp.changed', 'whatsapp_phone_number_id', 'whatsapp_number', 'whatsapp_status'
  );

-- The inbox: one row per inbound message. The sender and the text are a person's: never in domain_events, never
-- logged, purged after 14 days (longer than Meta's 7-day retries, so a late repeat is still recognised).
create table public.whatsapp_events (
  id uuid primary key default gen_random_uuid(),
  -- Meta's message id (wamid).
  message_id text not null unique check (char_length(message_id) <= 256),
  -- The number the message was sent to. Null store: no store holds it; recorded and nothing else happens.
  phone_number_id text not null check (char_length(phone_number_id) <= 32),
  store_id uuid references public.stores (id) on delete set null,
  -- Who wrote: the business-scoped user id when Meta sends one, else the WhatsApp number.
  wa_id text not null check (char_length(wa_id) <= 160),
  -- The sender's number when Meta includes it (it may not, for a user with a username).
  sender_phone text check (sender_phone ~ '^[0-9]{6,20}$'),
  type text not null check (char_length(type) <= 40),
  body text check (char_length(body) <= 4096),
  received_at timestamptz not null default now(),
  handled_at timestamptz
);
create index whatsapp_events_received_idx on public.whatsapp_events (received_at);
create index whatsapp_events_store_idx on public.whatsapp_events (store_id);

alter table public.whatsapp_events enable row level security;
revoke all on table public.whatsapp_events from anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_events to service_role;

-- Stores one inbound message once and, when it was new and a store holds the number, queues `whatsapp.received`
-- (payload: nothing personal; the worker reads the row). Returns 'NEW', 'REPEAT' or 'UNKNOWN_NUMBER'.
create function public.record_whatsapp_event(
  p_message_id text,
  p_phone_number_id text,
  p_wa_id text,
  p_sender_phone text,
  p_type text,
  p_body text,
  p_request_id text default null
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
  insert into public.whatsapp_events (message_id, phone_number_id, store_id, wa_id, sender_phone, type, body)
  values (p_message_id, p_phone_number_id, v_store, p_wa_id, p_sender_phone, p_type, p_body)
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

create function public.purge_whatsapp_events(p_now timestamptz default now(), p_keep interval default '14 days')
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from public.whatsapp_events where received_at < p_now - p_keep returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text),
  public.purge_whatsapp_events(timestamptz, interval)
from public, anon, authenticated;
grant execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text),
  public.purge_whatsapp_events(timestamptz, interval)
to service_role;

select pgmq.create('q_whatsapp');
insert into public.event_subscriptions (event_type, queue_name) values ('whatsapp.received', 'q_whatsapp');

-- 21:32 UTC is 03:02 IST, after the other nightly purges.
select cron.schedule('purge-whatsapp-events', '32 21 * * *', $$select public.purge_whatsapp_events()$$);
