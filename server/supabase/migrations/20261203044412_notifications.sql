-- Notifications (P6.3): the in-app rows, the devices that receive Web Push, and create_notification, the only writer
-- of a row and of the pushes it queues. The worker's notify handler (jobs/notify.ts) decides who is told what.

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  store_id uuid references public.stores (id) on delete set null,
  -- No foreign key: domain_events is purged on its own 30-day clock.
  event_id uuid not null,
  type text not null,
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 300),
  -- Where a tap leads (`path`) and the order it is about; never a phone number or a pickup code.
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  -- An event delivered twice by the queue makes one row per user.
  unique (event_id, user_id)
);
-- The inbox: one user's rows, newest first, the id breaking ties (the page cursor is the pair).
create index notifications_user_created_idx on public.notifications (user_id, created_at desc, id desc);
-- The 30-day purge, and a store's deletion setting store_id to null.
create index notifications_created_idx on public.notifications (created_at);
create index notifications_store_idx on public.notifications (store_id);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- One device's push service URL. Unique: a device that signs in as someone else is re-bound, not duplicated.
  endpoint text not null unique check (char_length(endpoint) <= 1024),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  user_agent text check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- Set when the push service answers 404 or 410, or the user turns push off: never sent to again.
  revoked_at timestamptz
);
-- create_notification's read (one user's live devices), the device cap, and an account's deletion.
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;
revoke all on table public.notifications, public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on table public.notifications, public.push_subscriptions to service_role;

-- Inserts the row and, when `p_push`, queues one `push.send` per live subscription of the user, in one transaction.
-- A repeat (the unique key) inserts nothing, queues nothing and returns false. The message has the outbox's shape
-- (docs/JOBS.md) so the same runner consumes it; `occurredAt` is the event's, so the push handler's staleness rule
-- measures from the event, not from this call. Security definer: the queue tables belong to the migration's role.
create function public.create_notification(
  p_user_id uuid,
  p_store_id uuid,
  p_event_id uuid,
  p_type text,
  p_title text,
  p_body text,
  p_data jsonb,
  p_push boolean,
  p_occurred_at timestamptz,
  p_request_id text default null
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
  return true;
end;
$$;

-- Time is a parameter, so tests choose it instead of back-dating rows. Returns the number of rows deleted.
create function public.purge_notifications(p_now timestamptz default now(), p_keep interval default '30 days')
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from public.notifications where created_at < p_now - p_keep returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke execute on function
  public.create_notification(uuid, uuid, uuid, text, text, text, jsonb, boolean, timestamptz, text),
  public.purge_notifications(timestamptz, interval)
from public, anon, authenticated;

grant execute on function
  public.create_notification(uuid, uuid, uuid, text, text, text, jsonb, boolean, timestamptz, text),
  public.purge_notifications(timestamptz, interval)
to service_role;

-- 21:22 UTC is 02:52 IST, between purge-domain-events and purge-session-activity. pg_cron runs it as the
-- migration's role.
select cron.schedule('purge-notifications', '22 21 * * *', $$select public.purge_notifications()$$);

insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'notifications_push',
  'Web Push for order updates, to customers and store staff who switched it on (P6.3).',
  false,
  true
);
