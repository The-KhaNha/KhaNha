-- P16 PR 01 (plans/P16_WHATSAPP_SHARED_NUMBER_AND_CHAT.md, D1, D2, D4): a café without a number of its own can be on
-- the platform's shared WhatsApp number (KhaNha's, WHATSAPP_PLATFORM_PHONE_NUMBER_ID). A customer writing to it is
-- routed to the café they chose; until they choose, the worker asks (PR 02). A café's own number wins.

-- An admin puts a café on the shared number; its own LIVE number still wins when it has one.
alter table public.stores add column whatsapp_shared boolean not null default false;

-- The switch is an admin's change to how a café is reached, audited with its number (20261221140000_whatsapp_numbers.sql).
drop trigger stores_whatsapp_audit on public.stores;
create trigger stores_whatsapp_audit
  after update of whatsapp_phone_number_id, whatsapp_number, whatsapp_status, whatsapp_shared on public.stores
  for each row execute function public.audit_row_change(
    'store_whatsapp.changed', 'whatsapp_phone_number_id', 'whatsapp_number', 'whatsapp_status', 'whatsapp_shared'
  );

-- Which café a customer on the shared number is talking to (D4): written by the turn that chose it, read by
-- record_whatsapp_event. Not on whatsapp_chats, which needs the café before the row exists. Service role only.
create table public.whatsapp_routes (
  phone_number_id text not null check (char_length(phone_number_id) <= 32),
  wa_id text not null check (char_length(wa_id) <= 160),
  store_id uuid not null references public.stores (id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (phone_number_id, wa_id)
);
create index whatsapp_routes_store_id_idx on public.whatsapp_routes (store_id);
alter table public.whatsapp_routes enable row level security;
revoke all on table public.whatsapp_routes from public, anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_routes to service_role;

drop function public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text, text, text);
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
  p_media_mime text default null,
  p_shared_number_id text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_store uuid;
  v_id uuid;
  v_needs_store boolean := false;
begin
  -- A café's own number first: it wins over the shared one (D2). On the shared number itself, only a café LIVE on it
  -- (its own number is the platform's) wins; one that merely holds the id falls through to the customer's route.
  select id into v_store from public.stores
   where whatsapp_phone_number_id = p_phone_number_id
     and (p_phone_number_id is distinct from p_shared_number_id or whatsapp_status = 'LIVE');
  if v_store is null and p_phone_number_id = p_shared_number_id then
    -- The KhaNha number: the café this customer chose, while it is still on the number and open.
    select r.store_id into v_store
      from public.whatsapp_routes r
      join public.stores s on s.id = r.store_id
     where r.phone_number_id = p_phone_number_id
       and r.wa_id = p_wa_id
       and s.whatsapp_shared
       and s.status = 'ACTIVE'
       -- A café that went LIVE on its own number answers there, not here: the customer is asked again.
       and s.whatsapp_status <> 'LIVE';
    v_needs_store := v_store is null;
    -- A route in use is kept: the purge takes one unused for as long as the chats are kept.
    if v_store is not null then
      update public.whatsapp_routes set updated_at = now()
       where phone_number_id = p_phone_number_id and wa_id = p_wa_id;
    end if;
  end if;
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
  if v_store is null and not v_needs_store then
    return 'UNKNOWN_NUMBER';
  end if;
  perform public.emit_event(
    'whatsapp.received', 'whatsapp_event', v_id, v_store, '{}'::jsonb,
    jsonb_build_object('type', 'WEBHOOK'), p_request_id
  );
  -- No café yet: the worker asks which one (the picker, PR 02); the event has no store until then.
  return case when v_needs_store then 'NEEDS_STORE' else 'NEW' end;
end;
$$;

revoke execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text, text, text, text)
from public, anon, authenticated;
grant execute on function
  public.record_whatsapp_event(text, text, text, text, text, text, text, text, timestamptz, text, text, text, text)
to service_role;

-- purge_whatsapp_messages as in 20261221150000_whatsapp_chats.sql; new: a route unused as long goes with the chats.
create or replace function public.purge_whatsapp_messages(p_now timestamptz default now(), p_keep interval default '90 days')
returns integer
language sql
set search_path = ''
as $$
  with routes as (
    delete from public.whatsapp_routes where updated_at < p_now - p_keep
  ), deleted as (
    delete from public.whatsapp_messages where created_at < p_now - p_keep returning 1
  )
  select count(*)::integer from deleted;
$$;

-- create_notification as in 20261221140200_whatsapp_updates.sql; new: a café on the shared number also gets its order
-- updates queued (the sender sends them from the number it answers on, whatsapp.service sendWhatsAppNotification).
create or replace function public.create_notification(
  p_user_id uuid,
  p_store_id uuid,
  p_event_id uuid,
  p_type text,
  p_title text,
  p_body text,
  p_data jsonb,
  p_push boolean,
  p_occurred_at timestamptz,
  p_request_id text default null,
  p_whatsapp boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_subscription uuid;
begin
  insert into public.notifications (user_id, store_id, event_id, type, title, body, data)
  values (p_user_id, p_store_id, p_event_id, p_type, p_title, p_body, coalesce(p_data, '{}'::jsonb))
  on conflict (event_id, user_id) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;

  if p_push then
    for v_subscription in
      select id from public.push_subscriptions where user_id = p_user_id and revoked_at is null
    loop
      perform pgmq.send('q_notifications', jsonb_build_object(
        'eventId', p_event_id,
        'type', 'push.send',
        'aggregateId', v_id,
        'storeId', p_store_id,
        'payload', jsonb_build_object('notificationId', v_id, 'subscriptionId', v_subscription),
        'actor', null,
        'requestId', p_request_id,
        'occurredAt', p_occurred_at
      ));
    end loop;
  end if;

  if p_whatsapp
     and exists (select 1 from public.profiles
                  where id = p_user_id and whatsapp_id is not null and whatsapp_opt_in_at is not null)
     and exists (select 1 from public.stores
                  where id = p_store_id and (whatsapp_status = 'LIVE' or whatsapp_shared)) then
    perform pgmq.send('q_whatsapp', jsonb_build_object(
      'eventId', p_event_id,
      'type', 'whatsapp.send',
      'aggregateId', v_id,
      'storeId', p_store_id,
      'payload', jsonb_build_object('notificationId', v_id),
      'actor', null,
      'requestId', p_request_id,
      'occurredAt', p_occurred_at
    ));
  end if;
  return true;
end;
$$;
