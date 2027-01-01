-- P12 PR 04 (plans/P12_DISCOVERY.md): My restaurants, a person's kept stores. A pair of ids, read only for its owner
-- through the API (service_role); not audited and no domain event: nothing reacts to a favourite.

create table public.favourite_stores (
  user_id uuid not null references public.profiles (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, store_id)
);

-- A store's removal cascades through this.
create index favourite_stores_store_id_idx on public.favourite_stores (store_id);

alter table public.favourite_stores enable row level security;
revoke all on public.favourite_stores from public, anon, authenticated;
grant select, insert, delete on public.favourite_stores to service_role;

alter table public.site_settings
  add column max_favourite_stores integer not null default 50
    check (max_favourite_stores between 1 and 200);

-- Adds one; idempotent. The person's profile row is locked, so one person's adds queue and the count and the insert are
-- one step (two taps at the cap cannot both pass), and a deleted account writes nothing. NO KEY UPDATE: a checkout's
-- foreign-key KEY SHARE on the same row need not wait. Rows of stores no longer listed still count: the customer can
-- remove any of them.
create function public.add_favourite_store(p_user_id uuid, p_store_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_cap integer;
begin
  perform 1 from public.profiles where id = p_user_id and deleted_at is null for no key update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  perform 1 from public.stores where id = p_store_id and status = 'ACTIVE' and not is_template;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  perform 1 from public.favourite_stores where user_id = p_user_id and store_id = p_store_id;
  if found then
    return;
  end if;
  select max_favourite_stores into v_cap from public.site_settings;
  if (select count(*) from public.favourite_stores where user_id = p_user_id) >= v_cap then
    raise exception using message = 'FAVOURITES_LIMIT_REACHED', detail = jsonb_build_object('max', v_cap)::text;
  end if;
  insert into public.favourite_stores (user_id, store_id) values (p_user_id, p_store_id);
end;
$$;

revoke execute on function public.add_favourite_store(uuid, uuid) from public, anon, authenticated;
grant execute on function public.add_favourite_store(uuid, uuid) to service_role;

-- The person's kept stores, and the ones to suggest: an ACTIVE store where they collected two or more orders in the
-- last 90 days and that they have not kept. One round trip; read when the home or order page loads, never on a poll
-- (orders_user_id_created_at_idx bounds it to one person's 90 days).
create function public.favourite_stores_of(p_user_id uuid, p_now timestamptz default now())
returns table (store_ids uuid[], suggested_store_ids uuid[])
language sql
stable
set search_path = ''
as $$
  select
    coalesce(
      (select array_agg(f.store_id order by f.created_at desc, f.store_id)
         from public.favourite_stores f where f.user_id = p_user_id),
      '{}'
    ),
    coalesce(
      (select array_agg(o.store_id order by o.store_id)
         from (
           select o.store_id
             from public.orders o
             join public.stores s on s.id = o.store_id and s.status = 'ACTIVE' and not s.is_template
            where o.user_id = p_user_id
              and o.status = 'COLLECTED'
              and o.created_at >= p_now - interval '90 days'
              and not exists (
                select 1 from public.favourite_stores f where f.user_id = p_user_id and f.store_id = o.store_id
              )
            group by o.store_id
           having count(*) >= 2
         ) o),
      '{}'
    );
$$;

revoke execute on function public.favourite_stores_of(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.favourite_stores_of(uuid, timestamptz) to service_role;

-- delete_own_account keeps the profiles row, so the cascade above never fires for it: it deletes the rows by name, as it
-- does the other tables a person owns. The rest is 20261225110000_reviews.sql unchanged.
create or replace function public.delete_own_account(
  p_user_id uuid,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
-- Definer, as every transition function: the audit triggers it fires write audit_log as its owner.
security definer
set search_path = ''
as $$
declare
  v_profile record;
  v_reason text;
  v_stores uuid[];
  v_orders integer;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- FOR UPDATE, not NO KEY UPDATE: a checkout inserting an order takes KEY SHARE on this row for its foreign key, so
  -- it waits for this transaction, and every order placed before it is seen by the checks below.
  select id, role, deleted_at into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_profile.deleted_at is not null then
    return false;
  end if;

  v_reason := case
    when v_profile.role = 'ADMIN' then 'ADMIN'
    when exists (select 1 from public.brands where owner_id = p_user_id) then 'BRAND_OWNER'
    when exists (
      select 1 from public.orders
       where user_id = p_user_id
         and status in ('PENDING_PAYMENT', 'AWAITING_ACCEPTANCE', 'PLACED', 'PREPARING', 'READY')
    ) then 'LIVE_ORDER'
    when exists (
      select 1 from public.payments p join public.orders o on o.id = p.order_id
       where o.user_id = p_user_id and p.state in ('CREATED', 'PENDING')
         -- An abandoned checkout's payment the reconciler stopped looking for (PAYMENT_LOOKBACK_HOURS in
         -- server/src/jobs/reconcile.ts) can no longer settle: it holds nothing up.
         and not (o.status = 'ABANDONED' and o.hold_expires_at < now() - interval '24 hours')
    ) or exists (
      select 1 from public.refunds r join public.orders o on o.id = r.order_id
       where o.user_id = p_user_id and r.state <> 'PROCESSED'
    ) then 'MONEY_PENDING'
    when exists (
      select 1 from public.complaints where user_id = p_user_id and status in ('OPEN', 'ESCALATED')
    ) then 'OPEN_COMPLAINT'
  end;
  if v_reason is not null then
    raise exception using message = 'ACCOUNT_IN_USE', detail = jsonb_build_object('reason', v_reason)::text;
  end if;

  -- The orders keep their amounts, items and history; the name, phone and note that identify the person go.
  update public.orders
     set customer_name = 'Deleted customer', customer_phone = null, note = null
   where user_id = p_user_id;
  get diagnostics v_orders = row_count;

  -- Their ratings keep counting, as anonymous stars and thumbs; the words they chose (comment and tags) go.
  update public.store_reviews set comment = null, tags = '{}' where user_id = p_user_id;

  -- Audited by store_memberships_audit (a delete records the old values), under the actor set above.
  with gone as (delete from public.store_memberships where user_id = p_user_id returning store_id)
  select coalesce(array_agg(store_id), '{}') into v_stores from gone;

  delete from public.push_subscriptions where user_id = p_user_id;
  delete from public.notifications where user_id = p_user_id;
  delete from public.session_activity where user_id = p_user_id;
  delete from public.favourite_stores where user_id = p_user_id;

  update public.profiles
     set name = 'Deleted customer', email = 'deleted-' || p_user_id || '@deleted.invalid', phone = null,
         deleted_at = now()
   where id = p_user_id;

  -- Ids and counts only: the event outlives nothing personal.
  perform public.emit_event(
    'account.deleted', 'profile', p_user_id, null,
    jsonb_build_object('ordersAnonymised', v_orders, 'storesLeft', to_jsonb(v_stores)),
    p_actor, p_request_id
  );
  return true;
end;
$$;
