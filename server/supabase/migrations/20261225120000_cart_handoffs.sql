-- P7-B.3c, PR 26: the cart handoff. "Review and pay" in the WhatsApp chat turns the chat's cart into a one-time link to
-- the website's cart (/cart#handoff=<token>); the chat keeps its cart until the website opens the link. The website reads it once,
-- prices it from the menu at checkout (a handoff holds no price), and records the order it became. From that order the
-- customer may link the chat in one tap, only when the account's phone is already proved (a code sent to it) and is
-- the number the chat wrote from; a handoff never proves a phone (security scan F12).

create table public.cart_handoffs (
  id uuid primary key default gen_random_uuid(),
  -- sha-256 of the token, hex: the token itself lives only in the link the chat sent.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  store_id uuid not null references public.stores (id) on delete cascade,
  -- Server-side only: the chat it came from and the number it wrote from (whatsapp_events.sender_phone is purged on
  -- its own schedule). Personal data: never in a response, a log or an event payload.
  chat_id uuid not null references public.whatsapp_chats (id) on delete cascade,
  -- The same bound as whatsapp_events.sender_phone, which it is copied from.
  sender_phone text check (sender_phone ~ '^[0-9]{6,20}$'),
  -- The chat's cart as committed: [{ "itemId": uuid, "quantity": int }], never a price.
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 100),
  expires_at timestamptz not null,
  read_at timestamptz,
  -- No FK, like whatsapp_chats.order_id: reset_demo_orders truncates orders.
  order_id uuid,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create index cart_handoffs_store_id_idx on public.cart_handoffs (store_id);
create index cart_handoffs_chat_id_idx on public.cart_handoffs (chat_id);
create index cart_handoffs_expires_at_idx on public.cart_handoffs (expires_at);
create index cart_handoffs_order_id_idx on public.cart_handoffs (order_id) where order_id is not null;

alter table public.cart_handoffs enable row level security;
revoke all on table public.cart_handoffs from anon, authenticated;
grant select, insert, update, delete on table public.cart_handoffs to service_role;

-- apply_chat_turn as in 20261221150100_whatsapp_ordering.sql, with `p_handoff`: { "tokenHash", "senderPhone",
-- "ttlSeconds" }. The handoff holds the cart the turn read (locked, at the version checked), so a STALE turn leaves no
-- handoff behind and the link always carries what the chat showed. A new link, or any change to the cart, retires the
-- chat's unopened links, so no link opens a cart the chat no longer shows.
drop function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[]);
create function public.apply_chat_turn(
  p_event_id uuid,
  p_chat_id uuid,
  p_version integer,
  p_changes jsonb,
  p_inbox text[] default '{}',
  p_handoff jsonb default null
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
  insert into public.whatsapp_messages (chat_id, store_id, direction, body)
  select p_chat_id, v_chat.store_id, 'IN', body from unnest(p_inbox) as body;
  update public.whatsapp_events set handled_at = now() where id = p_event_id;
  return 'APPLIED';
end;
$$;

revoke execute on function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[], jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_chat_turn(uuid, uuid, integer, jsonb, text[], jsonb) to service_role;

-- The website's one read of a handoff: marked read in the same statement, so two tabs opening the link get it once,
-- and the chat's cart emptied in the same transaction (it moved to the website). Unknown, spent, expired and a store
-- no longer trading are alike: no row. The store is read in the same statement, so nothing after the claim can fail
-- with the token already spent.
create function public.claim_cart_handoff(p_token_hash text, p_now timestamptz default now())
returns table (id uuid, store_id uuid, store_slug text, store_name text, items jsonb)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_chat uuid;
begin
  -- The chat first, as apply_chat_turn takes them (the chat, then its links): the other order deadlocks with a turn.
  select h.chat_id into v_chat from public.cart_handoffs h where h.token_hash = p_token_hash;
  if v_chat is null then
    return;
  end if;
  perform 1 from public.whatsapp_chats c where c.id = v_chat for update;
  return query
    with claimed as (
      update public.cart_handoffs h
         set read_at = p_now
        from public.stores s
       where h.token_hash = p_token_hash
         and h.read_at is null
         -- The clock after the chat lock, not the transaction's start: a turn that retired the link while this claim
         -- waited set expires_at to its own start, later than p_now's.
         and h.expires_at > greatest(p_now, clock_timestamp())
         and s.id = h.store_id
         and s.status = 'ACTIVE'
      returning h.id, h.store_id, s.slug, s.name, h.items, h.chat_id
    ), emptied as (
      -- A changed cart retired the link (apply_chat_turn), so an open link's cart is the chat's: checked anyway.
      update public.whatsapp_chats c
         set cart = '[]'::jsonb
        from claimed
       where c.id = claimed.chat_id and c.cart = claimed.items
    )
    select claimed.id, claimed.store_id, claimed.slug, claimed.name, claimed.items from claimed;
end;
$$;

-- Links the chat a handoff came from to the account whose order it became, on the customer's tap. 'LINKED' (also when
-- it already is); 'NO_MATCH' when the order is not theirs or came from no handoff, the chat wrote from no number, or the
-- account's phone is not proved or is another number (a forwarded link links nobody); 'TAKEN' when another account
-- has the chat. Never sets phone_verified_at. Locks as link_whatsapp: the sender, then the profile.
create function public.link_whatsapp_from_order(
  p_user_id uuid,
  p_order_id uuid,
  p_now timestamptz default now(),
  p_request_id text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_phone text;
  v_wa_id text;
  v_profile public.profiles;
  v_actor jsonb;
begin
  select h.sender_phone, c.wa_id into v_phone, v_wa_id
    from public.cart_handoffs h
    join public.whatsapp_chats c on c.id = h.chat_id
    join public.orders o on o.id = h.order_id
   where h.order_id = p_order_id and o.user_id = p_user_id
   order by h.created_at desc
   limit 1;
  if v_phone is null then
    return 'NO_MATCH';
  end if;
  perform pg_advisory_xact_lock(hashtext('link_whatsapp:' || v_phone));
  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found
     or v_profile.deleted_at is not null
     or v_profile.phone_verified_at is null
     or regexp_replace(coalesce(v_profile.phone, ''), '\D', '', 'g') <> v_phone then
    return 'NO_MATCH';
  end if;
  -- Linked and getting updates: nothing to do. Linked but stopped (STOP keeps the chat): turned back on below.
  if v_profile.whatsapp_id in (v_wa_id, v_phone) and v_profile.whatsapp_opt_in_at is not null then
    return 'LINKED';
  end if;
  if exists (select 1 from public.profiles
              where whatsapp_id in (v_wa_id, v_phone) and id <> p_user_id) then
    return 'TAKEN';
  end if;

  v_actor := jsonb_build_object('type', 'USER', 'id', p_user_id);
  perform set_config('app.actor', v_actor::text, true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  begin
    update public.profiles
       set whatsapp_id = v_wa_id,
           whatsapp_opt_in_at = p_now
     where id = p_user_id;
  exception when unique_violation then
    return 'TAKEN';
  end;
  perform public.emit_event('whatsapp.linked', 'profile', p_user_id, null, '{}'::jsonb, v_actor, p_request_id);
  return 'LINKED';
end;
$$;

-- A day past expiry: the order a handoff became can still link its chat in one tap for that long (after it, the order
-- page offers a link code, as for any order).
create function public.purge_cart_handoffs(p_now timestamptz default now(), p_keep interval default '1 day')
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from public.cart_handoffs where expires_at < p_now - p_keep returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke execute on function
  public.claim_cart_handoff(text, timestamptz),
  public.link_whatsapp_from_order(uuid, uuid, timestamptz, text),
  public.purge_cart_handoffs(timestamptz, interval)
from public, anon, authenticated;
grant execute on function
  public.claim_cart_handoff(text, timestamptz),
  public.link_whatsapp_from_order(uuid, uuid, timestamptz, text),
  public.purge_cart_handoffs(timestamptz, interval)
to service_role;

select cron.schedule('purge-cart-handoffs', '52 21 * * *', $$select public.purge_cart_handoffs()$$);

-- On: "Review and pay" now carries the cart (20261221150100_whatsapp_ordering.sql kept it off until this).
update public.feature_flags set enabled = true where key = 'whatsapp_ordering';
