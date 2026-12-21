-- Self-service account deletion (ROADMAP P9.4, the Privacy policy's right to erasure). The profile row stays, because
-- orders and complaints reference it and keep the money and dispute history the law requires; what identifies the
-- person is removed from it and from their orders, and everything kept only for them is deleted. The API then
-- soft-deletes the auth user (GoTrue obfuscates its email and ends its sessions), which also frees the email for a new
-- sign-up: the placeholder written below is unique, so the new profile's insert cannot collide with this one.

-- When the account was deleted. requireAuth refuses a profile that has one, so an access token still in its hour stops
-- working at once on every API process (the session check caches an "ok" for minutes). The email cannot be the marker:
-- on_auth_user_email_changed copies GoTrue's obfuscated address over the placeholder when the auth user goes.
alter table public.profiles add column deleted_at timestamptz;

-- Refuses with ACCOUNT_IN_USE (detail.reason) while anything still needs the person: a live order, money still moving
-- for them (a payment not settled or a refund not finished), an open complaint, a brand they own (an admin hands it
-- over first) or the ADMIN role (another admin removes it first, so the site never loses its last one by accident).
-- Returns true when it anonymised now, false when the profile was already deleted (a repeat changes and emits nothing).
create function public.delete_own_account(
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

  -- Audited by store_memberships_audit (a delete records the old values), under the actor set above.
  with gone as (delete from public.store_memberships where user_id = p_user_id returning store_id)
  select coalesce(array_agg(store_id), '{}') into v_stores from gone;

  delete from public.push_subscriptions where user_id = p_user_id;
  delete from public.notifications where user_id = p_user_id;
  delete from public.session_activity where user_id = p_user_id;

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

revoke execute on function public.delete_own_account(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.delete_own_account(uuid, jsonb, text) to service_role;

-- q_accounts: the worker soft-deletes the auth user from account.deleted when the API's own attempt failed (an Auth
-- outage), so a deletion never stops halfway with the email still taken.
select pgmq.create('q_accounts');
insert into public.event_subscriptions (event_type, queue_name) values ('account.deleted', 'q_accounts');

-- An order for a deleted account: a checkout already past requireAuth when the deletion committed. KEY SHARE waits for
-- delete_own_account's FOR UPDATE and then re-reads the committed row, so this sees deleted_at; the foreign key's own
-- lock comes after BEFORE triggers, too late to stop the insert. Definer: a row lock needs UPDATE on profiles.
create function public.orders_refuse_deleted_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles where id = new.user_id and deleted_at is null for key share;
  if not found then
    raise exception using message = 'UNAUTHORIZED';
  end if;
  return new;
end;
$$;

revoke execute on function public.orders_refuse_deleted_account() from public, anon, authenticated;

create trigger orders_refuse_deleted_account
  before insert on public.orders
  for each row execute function public.orders_refuse_deleted_account();
