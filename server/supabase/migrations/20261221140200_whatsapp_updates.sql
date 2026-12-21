-- P7-B.3a, PR 21: order updates on WhatsApp, a third channel behind the same notification rows (ADR-010). Each
-- message is a paid template, sent from the order's café's number; a site-wide monthly cap bounds the bill and starts
-- at 0, so nothing is sent until an admin chooses a number.

alter table public.site_settings
  add column whatsapp_monthly_template_cap integer not null default 0
    check (whatsapp_monthly_template_cap between 0 and 1000000);

-- One row per notification sent on WhatsApp: the month's count against the cap (its attempts), and the send's own
-- idempotency (a redelivered job finds its row with sent_at set and sends nothing). Purged after 62 days, past the
-- month it counts in.
create table public.whatsapp_sends (
  notification_id uuid primary key,
  store_id uuid references public.stores (id) on delete set null,
  claimed_at timestamptz not null default now(),
  -- Each try Meta may have accepted counts: a retry after a lost answer can deliver a second message, so it takes a
  -- second place. Only a refusal Meta confirmed gives one back (release_whatsapp_send).
  attempts integer not null default 1 check (attempts >= 1),
  sent_at timestamptz
);
create index whatsapp_sends_claimed_idx on public.whatsapp_sends (claimed_at);

alter table public.whatsapp_sends enable row level security;
revoke all on table public.whatsapp_sends from anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_sends to service_role;

-- Claims a place under this calendar month's (UTC) cap for one try of one notification: the month counts attempts.
-- 'CLAIMED' for a new claim or a retry of an unsent one (one more attempt; a claim from an earlier month is re-admitted
-- under this month's cap as its first), 'SENT' when it already went, 'CAPPED' when the month is full. One lock
-- serialises the count.
create function public.claim_whatsapp_send(p_notification_id uuid, p_store_id uuid, p_now timestamptz default now())
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_sent timestamptz;
  v_cap integer;
  v_used integer;
begin
  perform pg_advisory_xact_lock(hashtext('claim_whatsapp_send'));
  select sent_at into v_sent from public.whatsapp_sends where notification_id = p_notification_id;
  if v_sent is not null then
    return 'SENT';
  end if;
  select whatsapp_monthly_template_cap into v_cap from public.site_settings;
  select coalesce(sum(attempts), 0) into v_used from public.whatsapp_sends
   where claimed_at >= date_trunc('month', p_now at time zone 'UTC') at time zone 'UTC';
  if v_used >= coalesce(v_cap, 0) then
    return 'CAPPED';
  end if;
  -- A retry this month adds an attempt; an unsent claim from an earlier month moves here as this month's first.
  insert into public.whatsapp_sends (notification_id, store_id, claimed_at) values (p_notification_id, p_store_id, p_now)
  on conflict (notification_id) do update
    set attempts = case when whatsapp_sends.claimed_at >= date_trunc('month', p_now at time zone 'UTC') at time zone 'UTC'
                        then whatsapp_sends.attempts + 1 else 1 end,
        claimed_at = case when whatsapp_sends.claimed_at >= date_trunc('month', p_now at time zone 'UTC') at time zone 'UTC'
                          then whatsapp_sends.claimed_at else excluded.claimed_at end;
  return 'CLAIMED';
end;
$$;

-- Gives back the place of one try Meta refused (a confirmed refusal, never a lost answer): one attempt fewer, and the
-- row goes when none is left. A sent row is never touched.
create function public.release_whatsapp_send(p_notification_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('claim_whatsapp_send'));
  delete from public.whatsapp_sends where notification_id = p_notification_id and sent_at is null and attempts = 1;
  update public.whatsapp_sends set attempts = attempts - 1
   where notification_id = p_notification_id and sent_at is null and attempts > 1;
end;
$$;

revoke execute on function public.release_whatsapp_send(uuid) from public, anon, authenticated;
grant execute on function public.release_whatsapp_send(uuid) to service_role;

revoke execute on function public.claim_whatsapp_send(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_whatsapp_send(uuid, uuid, timestamptz) to service_role;

-- From the body in 20261203044412_notifications.sql; new: `p_whatsapp`. When true, and the recipient's chat is linked
-- and opted in and the store's number is LIVE, one `whatsapp.send` goes to q_whatsapp beside the pushes, in the same
-- transaction as the row: a repeated event inserts nothing and so queues nothing. The payload names the notification
-- only, never a number. The old signature is dropped so named calls cannot reach two overloads.
drop function public.create_notification(uuid, uuid, uuid, text, text, text, jsonb, boolean, timestamptz, text);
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
     and exists (select 1 from public.stores where id = p_store_id and whatsapp_status = 'LIVE') then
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

revoke execute on function
  public.create_notification(uuid, uuid, uuid, text, text, text, jsonb, boolean, timestamptz, text, boolean)
from public, anon, authenticated;
grant execute on function
  public.create_notification(uuid, uuid, uuid, text, text, text, jsonb, boolean, timestamptz, text, boolean)
to service_role;

-- 21:37 UTC is 03:07 IST.
select cron.schedule(
  'purge-whatsapp-sends', '37 21 * * *',
  $$delete from public.whatsapp_sends where claimed_at < now() - interval '62 days'$$
);

-- On (D25): it still sends nothing until a café's number is LIVE and the monthly cap is above 0.
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'notifications_whatsapp',
  'Order updates on WhatsApp, from the café''s own number, to customers who linked their chat (P7-B.3a).',
  true,
  true
);
