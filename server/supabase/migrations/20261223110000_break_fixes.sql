-- /break before the release (23 December 2026).
--
-- A reclaim (forget_unproved_ways_in) ended a squatter's sessions in Supabase Auth, but their access token stayed valid
-- for up to an hour and the API's idle check cached "ok" for minutes: in that window they could link WhatsApp again,
-- add push, change the phone or delete the account. profiles.sessions_revoked_at is when the sessions ended; requireAuth
-- refuses every token issued before it.
alter table public.profiles add column sessions_revoked_at timestamptz;

-- As in 20261223090100_account_reclaim.sql, also stamping sessions_revoked_at.
create or replace function public.forget_unproved_ways_in(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.users
     set encrypted_password = null, phone = null, phone_confirmed_at = null, phone_change = ''
   where id = p_user_id;
  update public.profiles
     set phone_verified_at = null, whatsapp_id = null, whatsapp_opt_in_at = null, sessions_revoked_at = now()
   where id = p_user_id;
  delete from public.whatsapp_link_codes where user_id = p_user_id;
  delete from public.push_subscriptions where user_id = p_user_id;
  delete from auth.mfa_factors f
   where f.user_id = p_user_id
     and not exists (select 1 from public.profiles p where p.id = p_user_id and p.role = 'ADMIN');
  delete from auth.sessions where user_id = p_user_id;
end;
$$;

-- An abandoned checkout keeps its payment CREATED (nothing expires it), so delete_own_account answered MONEY_PENDING
-- for good to anyone who once opened Pay and left. As in 20261221050350_account_deletion.sql, except that a payment of
-- an ABANDONED order whose hold ended before the reconciler's lookback no longer counts.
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
